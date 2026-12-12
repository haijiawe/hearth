//! A tiny, allowlisting HTTP(S) proxy for a sandboxed child.
//!
//! Landlock can restrict a TCP `connect` to a port but not to a host. The proxy
//! closes that gap: the child may connect only to this loopback port, and every
//! CONNECT/absolute-URI request is checked against the operator's host allowlist
//! before any upstream socket is opened. TLS stays end-to-end because CONNECT is
//! relayed byte-for-byte after the check.
//!
//! Deliberately not a general web proxy: no authentication, no caching, no
//! rewriting beyond an absolute-form HTTP request line. It listens on loopback
//! only and exists for one sandbox at a time.
//!
//! UDP and direct DNS are outside this mechanism; the Linux support detail says
//! so instead of claiming a whole-network guarantee.

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::Duration;

const HEAD_LIMIT: usize = 16 * 1024;

pub(crate) struct AllowlistProxy {
    addr: SocketAddr,
    stop: Arc<AtomicBool>,
    worker: Mutex<Option<JoinHandle<()>>>,
}

impl AllowlistProxy {
    pub(crate) fn start(allow: Vec<String>) -> std::io::Result<Self> {
        let listener = TcpListener::bind("127.0.0.1:0")?;
        listener.set_nonblocking(true)?;
        let addr = listener.local_addr()?;
        let stop = Arc::new(AtomicBool::new(false));
        let worker_stop = Arc::clone(&stop);
        let worker = std::thread::Builder::new()
            .name("ae-sandbox-proxy".to_string())
            .spawn(move || accept_loop(listener, allow, worker_stop))?;
        Ok(Self {
            addr,
            stop,
            worker: Mutex::new(Some(worker)),
        })
    }

    pub(crate) fn port(&self) -> u16 {
        self.addr.port()
    }

    pub(crate) fn url(&self) -> String {
        format!("http://{}", self.addr)
    }

    pub(crate) fn stop(&self) {
        self.stop.store(true, Ordering::SeqCst);
        // Wake the nonblocking accept loop immediately instead of waiting for
        // its next poll tick.
        let _ = TcpStream::connect_timeout(&self.addr, Duration::from_millis(200));
        let worker = self
            .worker
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .take();
        if let Some(worker) = worker {
            let _ = worker.join();
        }
    }
}

impl Drop for AllowlistProxy {
    fn drop(&mut self) {
        self.stop();
    }
}

fn accept_loop(listener: TcpListener, allow: Vec<String>, stop: Arc<AtomicBool>) {
    while !stop.load(Ordering::SeqCst) {
        match listener.accept() {
            Ok((stream, _)) => {
                let allow = allow.clone();
                let _ = std::thread::Builder::new()
                    .name("ae-sandbox-proxy-conn".to_string())
                    .spawn(move || {
                        let _ = serve(stream, &allow);
                    });
            }
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(_) => break,
        }
    }
}

fn serve(mut client: TcpStream, allow: &[String]) -> std::io::Result<()> {
    client.set_read_timeout(Some(Duration::from_secs(10)))?;
    client.set_write_timeout(Some(Duration::from_secs(10)))?;
    let request = read_head(&mut client)?;
    let Some((head, first, method, target)) = parse_request(&request) else {
        return reject(&mut client, "400 Bad Request");
    };
    let (host, port, rewritten) = match method.as_str() {
        "CONNECT" => {
            let (host, port) = match split_host_port(&target, 443) {
                Some(value) => value,
                None => return reject(&mut client, "400 Bad Request"),
            };
            (host, port, None)
        }
        _ => {
            let Some((host, port, path)) = absolute_uri(&target) else {
                return reject(&mut client, "501 Only an absolute-form HTTP URI is proxied");
            };
            let first = format!(
                "{method} {path} {}\r\n",
                first.rsplit_once(' ').map_or("", |(_, v)| v)
            );
            let mut rewritten = Vec::with_capacity(head.len());
            rewritten.extend_from_slice(first.as_bytes());
            // Every header line after the request line stays byte-for-byte.
            for line in head.split_inclusive(|byte| *byte == b'\n').skip(1) {
                rewritten.extend_from_slice(line);
            }
            (host, port, Some(rewritten))
        }
    };
    if !allowed(&host, allow) {
        return reject(&mut client, "403 Host not in sandbox allowlist");
    }
    let upstream = match connect(&host, port) {
        Ok(stream) => stream,
        Err(_) => return reject(&mut client, "502 Upstream connect failed"),
    };
    if method == "CONNECT" {
        client.write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n")?;
    } else if let Some(rewritten) = rewritten {
        upstream.set_read_timeout(Some(Duration::from_secs(10)))?;
        let mut upstream = upstream;
        upstream.write_all(&rewritten)?;
        return relay(client, upstream);
    }
    relay(client, upstream)
}

fn read_head(client: &mut TcpStream) -> std::io::Result<Vec<u8>> {
    let mut buffer = Vec::with_capacity(4096);
    let mut chunk = [0u8; 1024];
    while buffer.len() < HEAD_LIMIT {
        let read = client.read(&mut chunk)?;
        if read == 0 {
            break;
        }
        buffer.extend_from_slice(&chunk[..read]);
        if buffer.windows(4).any(|window| window == b"\r\n\r\n") {
            break;
        }
    }
    if buffer.len() > HEAD_LIMIT {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "proxy request headers exceed the limit",
        ));
    }
    Ok(buffer)
}

fn parse_request(request: &[u8]) -> Option<(&[u8], String, String, String)> {
    let head_end = request
        .windows(4)
        .position(|window| window == b"\r\n\r\n")
        .map(|index| index + 4)
        .unwrap_or(request.len());
    let head = &request[..head_end];
    let first_line = head.split(|byte| *byte == b'\r').next()?;
    let first = std::str::from_utf8(first_line).ok()?;
    let mut parts = first.split(' ');
    let method = parts.next()?.to_string();
    let target = parts.next()?.to_string();
    let version = parts.next()?.to_string();
    if method.is_empty() || target.is_empty() || version.is_empty() {
        return None;
    }
    Some((head, format!("{method} {target} {version}"), method, target))
}

fn split_host_port(target: &str, default_port: u16) -> Option<(String, u16)> {
    let (host, port) = match target.rsplit_once(':') {
        Some((host, port)) if !host.ends_with(']') || host.starts_with('[') => {
            (host, port.parse().ok()?)
        }
        _ => (target, default_port),
    };
    let host = host.trim_matches(['[', ']']).to_ascii_lowercase();
    if host.is_empty() {
        return None;
    }
    Some((host, port))
}

fn absolute_uri(target: &str) -> Option<(String, u16, String)> {
    let rest = target
        .strip_prefix("http://")
        .or_else(|| target.strip_prefix("https://"))?;
    let (authority, path) = match rest.split_once('/') {
        Some((authority, path)) => (authority, format!("/{path}")),
        None => (rest, "/".to_string()),
    };
    let (host, port) = split_host_port(
        authority,
        if target.starts_with("https://") {
            443
        } else {
            80
        },
    )?;
    Some((host, port, path))
}

fn allowed(host: &str, allow: &[String]) -> bool {
    allow.iter().any(|pattern| {
        let pattern = pattern.trim().to_ascii_lowercase();
        if let Some(suffix) = pattern.strip_prefix("*.") {
            host.ends_with(&format!(".{suffix}"))
        } else {
            host == pattern
        }
    })
}

fn connect(host: &str, port: u16) -> std::io::Result<TcpStream> {
    let addrs = (host, port).to_socket_addrs()?;
    let mut last = None;
    for addr in addrs {
        match TcpStream::connect_timeout(&addr, Duration::from_secs(5)) {
            Ok(stream) => {
                stream.set_read_timeout(Some(Duration::from_secs(10)))?;
                stream.set_write_timeout(Some(Duration::from_secs(10)))?;
                return Ok(stream);
            }
            Err(error) => last = Some(error),
        }
    }
    Err(last.unwrap_or_else(|| std::io::Error::new(std::io::ErrorKind::NotFound, "no address")))
}

fn relay(mut client: TcpStream, mut upstream: TcpStream) -> std::io::Result<()> {
    let mut client_reader = client.try_clone()?;
    let mut upstream_writer = upstream.try_clone()?;
    let forward = std::thread::spawn(move || {
        let _ = std::io::copy(&mut client_reader, &mut upstream_writer);
    });
    let _ = std::io::copy(&mut upstream, &mut client);
    let _ = forward.join();
    Ok(())
}

fn reject(client: &mut TcpStream, reason: &str) -> std::io::Result<()> {
    client.write_all(
        format!("HTTP/1.1 {reason}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").as_bytes(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_and_wildcard_hosts_match_but_suffix_tricks_do_not() {
        let allow = vec!["api.example.com".to_string(), "*.trusted.test".to_string()];
        assert!(allowed("api.example.com", &allow));
        assert!(allowed("a.trusted.test", &allow));
        assert!(!allowed("trusted.test", &allow));
        assert!(!allowed("evilapi.example.com", &allow));
        assert!(!allowed("api.example.com.evil.test", &allow));
    }

    #[test]
    fn connect_targets_and_absolute_uris_parse_with_default_ports() {
        assert_eq!(
            split_host_port("api.example.com:8443", 443),
            Some(("api.example.com".to_string(), 8443))
        );
        assert_eq!(
            split_host_port("api.example.com", 443),
            Some(("api.example.com".to_string(), 443))
        );
        assert_eq!(
            absolute_uri("http://api.example.com/a?b=1"),
            Some(("api.example.com".to_string(), 80, "/a?b=1".to_string()))
        );
        assert_eq!(
            absolute_uri("https://api.example.com"),
            Some(("api.example.com".to_string(), 443, "/".to_string()))
        );
        assert!(absolute_uri("ftp://api.example.com").is_none());
    }

    #[test]
    fn an_allowed_connect_relays_and_a_denied_one_gets_403() {
        let upstream = TcpListener::bind("127.0.0.1:0").expect("bind upstream");
        let upstream_addr = upstream.local_addr().expect("upstream address");
        let upstream_worker = std::thread::spawn(move || {
            let (mut stream, _) = upstream.accept().expect("accept upstream");
            let mut request = [0u8; 4];
            stream
                .read_exact(&mut request)
                .expect("read the tunneled request");
            assert_eq!(&request, b"ping");
            stream.write_all(b"pong").expect("write the tunneled reply");
        });
        let proxy = AllowlistProxy::start(vec!["localhost".to_string()]).expect("start proxy");
        let mut client = TcpStream::connect(("127.0.0.1", proxy.port())).expect("connect proxy");
        client
            .set_read_timeout(Some(Duration::from_secs(5)))
            .expect("read timeout");
        client
            .write_all(
                format!(
                    "CONNECT localhost:{} HTTP/1.1\r\nHost: localhost\r\n\r\n",
                    upstream_addr.port()
                )
                .as_bytes(),
            )
            .expect("send CONNECT");
        let mut reply = [0u8; 64];
        let read = client.read(&mut reply).expect("read the proxy answer");
        assert!(
            String::from_utf8_lossy(&reply[..read]).starts_with("HTTP/1.1 200"),
            "the allowed CONNECT must be established: {}",
            String::from_utf8_lossy(&reply[..read])
        );
        client.write_all(b"ping").expect("send tunneled bytes");
        let mut answer = [0u8; 4];
        client.read_exact(&mut answer).expect("read tunneled bytes");
        assert_eq!(&answer, b"pong");
        upstream_worker.join().expect("join upstream");

        let mut denied = TcpStream::connect(("127.0.0.1", proxy.port())).expect("connect proxy");
        denied
            .set_read_timeout(Some(Duration::from_secs(5)))
            .expect("read timeout");
        denied
            .write_all(
                b"CONNECT blocked.example.com:80 HTTP/1.1\r\nHost: blocked.example.com\r\n\r\n",
            )
            .expect("send a denied CONNECT");
        let mut reply = [0u8; 64];
        let read = denied.read(&mut reply).expect("read the denial");
        assert!(
            String::from_utf8_lossy(&reply[..read]).starts_with("HTTP/1.1 403"),
            "a host outside the allowlist must be rejected: {}",
            String::from_utf8_lossy(&reply[..read])
        );
    }
}
