//! `agent-evolution mcp`: the MCP servers in `config.json`, and the off switch.
//!
//! The runtime reads `mcp.servers` and dials every usable entry. This command
//! exists because an entry an operator wants to keep but not run had only one
//! option: delete it and retype it later. `disabled: true` keeps the command
//! and the headers, and `Config::usable_mcp_servers` skips it.
//!
//! Writes take the same cross-process lock `provideradmin` uses and replace the
//! file atomically, validating it with the loader the next process will use.

use std::collections::BTreeMap;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use agent_evolution_config::MCPServerConfig;
use serde_json::{json, Value};

use agent_evolution_server::control_route::{McpEntry, McpReport, McpUpdateRequest, MutationReply};

const EXIT_OK: i32 = 0;
const EXIT_FAILURE: i32 = 1;
const EXIT_USAGE: i32 = 2;

pub const USAGE: &str = "usage: agent-evolution mcp <command> [flags]

List, install, enable or disable the MCP servers in config.json. `disabled` keeps
an entry in the file without starting it.

commands:
  list                 every configured server and whether it is enabled
  enable <name>        set disabled=false
  disable <name>       set disabled=true
  install              add one server (fails on a duplicate name)
  update <name>        replace the editable fields of one server
  remove <name>        delete the entry

oauth:
  agent-evolution mcp login <server> [--no-browser|--manual]  authorize one HTTP server
  status <server>      whether a token is stored
  logout <server>      delete the stored token

flags:
  --json               machine-readable output
  --name <name>        server name (also a positional for enable/disable/update/remove)
  --command <program>  stdio program; may be repeated, first is argv[0]
  --arg <value>        one stdio argument; may be repeated
  --url <url>          http endpoint
  --transport <t>      stdio or http (inferred when omitted)
  --env <K=V>          one stdio environment pair; may be repeated
  --header <K=V>       one http header; may be repeated
  --timeout-ms <n>     one-call timeout; zero means the package default
  -h, --help           this message

exit codes: 0 ok, 1 failure, 2 usage
";

const VALUE_FLAGS: &[&str] = &[
    "name",
    "command",
    "arg",
    "url",
    "transport",
    "env",
    "header",
    "timeout-ms",
];

#[derive(Debug, Default)]
struct Options {
    json: bool,
    name: String,
    commands: Vec<String>,
    args: Vec<String>,
    url: String,
    transport: String,
    env: Vec<String>,
    headers: Vec<String>,
    timeout_ms: i32,
    positionals: Vec<String>,
}

pub fn run(args: &[String], stdout: &mut dyn Write, stderr: &mut dyn Write) -> i32 {
    if crate::wants_help(args) {
        let _ = stdout.write_all(USAGE.as_bytes());
        return EXIT_OK;
    }
    let reordered = crate::reorder_flags(args, VALUE_FLAGS);
    let Some(command) = crate::command_after_flags(&reordered, VALUE_FLAGS) else {
        let _ = stderr.write_all(USAGE.as_bytes());
        return EXIT_USAGE;
    };
    let opt = match parse(&reordered, stderr) {
        Ok(opt) => opt,
        Err(code) => return code,
    };
    match command.as_str() {
        "list" => list(opt.json, stdout, stderr),
        "enable" => set_enabled(false, &opt, &reordered, stdout, stderr),
        "disable" => set_enabled(true, &opt, &reordered, stdout, stderr),
        "install" => install(&opt, stdout, stderr),
        "update" => update_command(&opt, &reordered, stdout, stderr),
        "remove" => remove(&opt, &reordered, stdout, stderr),
        other => {
            let _ = writeln!(
                stderr,
                "agent-evolution mcp: unknown command {other:?}\n\n{USAGE}"
            );
            EXIT_USAGE
        }
    }
}

fn parse(args: &[String], stderr: &mut dyn Write) -> std::result::Result<Options, i32> {
    let mut opt = Options::default();
    let mut i = 0;
    while i < args.len() {
        let arg = &args[i];
        if !arg.starts_with('-') {
            opt.positionals.push(arg.clone());
            i += 1;
            continue;
        }
        let name = arg.trim_start_matches('-');
        let (name, inline) = match name.split_once('=') {
            Some((name, value)) => (name.to_string(), Some(value.to_string())),
            None => (name.to_string(), None),
        };
        let mut take = |index: &mut usize| -> std::result::Result<String, i32> {
            match inline.clone() {
                Some(value) => Ok(value),
                None => {
                    *index += 1;
                    match args.get(*index) {
                        Some(value) => Ok(value.clone()),
                        None => {
                            let _ = writeln!(stderr, "agent-evolution mcp: --{name} needs a value");
                            Err(EXIT_USAGE)
                        }
                    }
                }
            }
        };
        match name.as_str() {
            "json" if inline.is_none() => opt.json = true,
            "name" => opt.name = take(&mut i)?,
            "command" => opt.commands.push(take(&mut i)?),
            "arg" => opt.args.push(take(&mut i)?),
            "url" => opt.url = take(&mut i)?,
            "transport" => opt.transport = take(&mut i)?,
            "env" => opt.env.push(take(&mut i)?),
            "header" => opt.headers.push(take(&mut i)?),
            "timeout-ms" => {
                let value = take(&mut i)?;
                opt.timeout_ms = value.parse().map_err(|_| {
                    let _ = writeln!(stderr, "agent-evolution mcp: --timeout-ms needs a number");
                    EXIT_USAGE
                })?;
            }
            other => {
                let _ = writeln!(stderr, "agent-evolution mcp: unknown flag --{other}");
                return Err(EXIT_USAGE);
            }
        }
        i += 1;
    }
    Ok(opt)
}

fn config_path() -> std::result::Result<PathBuf, String> {
    agent_evolution_config::default_path().map_err(|error| error.message().to_string())
}

fn server_name<'a>(opt: &'a Options, args: &'a [String]) -> Option<&'a str> {
    if !opt.name.trim().is_empty() {
        return Some(opt.name.trim());
    }
    let command = args
        .iter()
        .find(|arg| matches!(arg.as_str(), "enable" | "disable" | "update" | "remove"))?;
    let mut saw = false;
    for arg in args {
        if arg == command {
            saw = true;
            continue;
        }
        if saw && !arg.starts_with('-') {
            return Some(arg.as_str());
        }
    }
    None
}

fn list(json: bool, stdout: &mut dyn Write, stderr: &mut dyn Write) -> i32 {
    match catalog() {
        Ok(report) => {
            if json {
                crate::write_json(stdout, stderr, "mcp list", &report)
            } else if report.servers.is_empty() {
                let _ = writeln!(stdout, "no MCP servers configured");
                EXIT_OK
            } else {
                let _ = writeln!(stdout, "name\tenabled\ttransport\ttarget");
                for server in report.servers {
                    let target = if server.url.is_empty() {
                        server.command.join(" ")
                    } else {
                        server.url
                    };
                    let _ = writeln!(
                        stdout,
                        "{}\t{}\t{}\t{}",
                        server.name,
                        if server.enabled { "yes" } else { "no" },
                        server.transport,
                        target
                    );
                }
                EXIT_OK
            }
        }
        Err(message) => {
            let _ = writeln!(stderr, "agent-evolution mcp: {message}");
            EXIT_FAILURE
        }
    }
}

/// The list the settings page renders. An entry that is structurally broken is
/// still listed with `complete:false`: it is in the file, and hiding it would
/// make the file and the panel disagree.
pub fn catalog() -> std::result::Result<McpReport, String> {
    let path = config_path()?;
    let cfg =
        agent_evolution_config::Config::load(&path).map_err(|error| error.message().to_string())?;
    let problems = cfg.mcp_warnings();
    let servers = cfg
        .mcp
        .servers
        .iter()
        .map(|server| McpEntry {
            name: server.name.clone(),
            transport: server.effective_transport().to_string(),
            command: server.command.clone(),
            url: server.url.clone(),
            env: server.env.clone(),
            headers: server.headers.clone(),
            timeout_ms: server.timeout_ms,
            enabled: !server.disabled,
            complete: !server.command.is_empty() || !server.url.trim().is_empty(),
            problem: problems
                .iter()
                .find(|line| line.contains(&format!("({:?})", server.name)))
                .cloned()
                .unwrap_or_default(),
        })
        .collect();
    Ok(McpReport { servers })
}

fn set_enabled(
    disabled: bool,
    opt: &Options,
    args: &[String],
    stdout: &mut dyn Write,
    stderr: &mut dyn Write,
) -> i32 {
    let Some(name) = server_name(opt, args).map(str::to_string) else {
        let _ = writeln!(
            stderr,
            "agent-evolution mcp: enable/disable needs a server name"
        );
        return EXIT_USAGE;
    };
    match patch_server(&name, |entry| {
        entry.insert("disabled".to_string(), Value::Bool(disabled));
        Ok(true)
    }) {
        Ok(()) => {
            let _ = writeln!(
                stdout,
                "{} {name}",
                if disabled { "disabled" } else { "enabled" }
            );
            EXIT_OK
        }
        Err(message) => {
            let _ = writeln!(stderr, "agent-evolution mcp: {message}");
            EXIT_FAILURE
        }
    }
}

fn install(opt: &Options, stdout: &mut dyn Write, stderr: &mut dyn Write) -> i32 {
    let name = opt.name.trim();
    if name.is_empty() {
        let _ = writeln!(stderr, "agent-evolution mcp: install needs --name");
        return EXIT_USAGE;
    }
    let mut command: Vec<String> = opt.commands.clone();
    command.extend(opt.args.iter().cloned());
    if command.is_empty() && opt.url.trim().is_empty() {
        let _ = writeln!(
            stderr,
            "agent-evolution mcp: install needs --command or --url"
        );
        return EXIT_USAGE;
    }
    let mut env = Vec::new();
    for pair in &opt.env {
        if !pair.contains('=') {
            let _ = writeln!(stderr, "agent-evolution mcp: --env needs K=V, got {pair:?}");
            return EXIT_USAGE;
        }
        env.push(pair.clone());
    }
    let mut headers = BTreeMap::new();
    for pair in &opt.headers {
        let Some((key, value)) = pair.split_once('=') else {
            let _ = writeln!(
                stderr,
                "agent-evolution mcp: --header needs K=V, got {pair:?}"
            );
            return EXIT_USAGE;
        };
        headers.insert(key.trim().to_string(), value.trim().to_string());
    }
    let entry = MCPServerConfig {
        name: name.to_string(),
        transport: opt.transport.trim().to_string(),
        command,
        env,
        url: opt.url.trim().to_string(),
        headers,
        timeout_ms: opt.timeout_ms,
        oauth: None,
        disabled: false,
    };
    match patch_root(|root| {
        let servers = servers_array(root)?;
        if servers
            .iter()
            .any(|server| server.get("name").and_then(Value::as_str) == Some(name))
        {
            return Err(format!("an MCP server named {name:?} already exists"));
        }
        servers.push(serde_json::to_value(&entry).map_err(|error| error.to_string())?);
        Ok(())
    }) {
        Ok(()) => {
            let _ = writeln!(stdout, "installed {name}");
            EXIT_OK
        }
        Err(message) => {
            let _ = writeln!(stderr, "agent-evolution mcp: {message}");
            EXIT_FAILURE
        }
    }
}

fn remove(opt: &Options, args: &[String], stdout: &mut dyn Write, stderr: &mut dyn Write) -> i32 {
    let Some(name) = server_name(opt, args).map(str::to_string) else {
        let _ = writeln!(stderr, "agent-evolution mcp: remove needs a server name");
        return EXIT_USAGE;
    };
    match patch_root(|root| {
        let servers = servers_array(root)?;
        let before = servers.len();
        servers.retain(|server| server.get("name").and_then(Value::as_str) != Some(name.as_str()));
        if servers.len() == before {
            return Err(format!("no MCP server named {name:?}"));
        }
        Ok(())
    }) {
        Ok(()) => {
            let _ = writeln!(stdout, "removed {name}");
            EXIT_OK
        }
        Err(message) => {
            let _ = writeln!(stderr, "agent-evolution mcp: {message}");
            EXIT_FAILURE
        }
    }
}

/// Replace the editable fields of one server. `disabled` and `oauth` are
/// deliberately untouched: the settings panel can turn a server off, but it
/// cannot silently drop a credential or a disabled state while saving a form.
pub fn update(request: &McpUpdateRequest) -> std::result::Result<MutationReply, String> {
    let name = request.name.trim();
    if name.is_empty() {
        return Err("an MCP server needs a name".to_string());
    }
    let transport = request.transport.trim();
    if !matches!(transport, "" | "stdio" | "http") {
        return Err(format!(
            "transport must be stdio or http, got {transport:?}"
        ));
    }
    let mut command: Vec<String> = request.command.clone();
    command.retain(|part| !part.trim().is_empty());
    if command.is_empty() && request.url.trim().is_empty() {
        return Err("a server needs a command or a url".to_string());
    }
    if request.timeout_ms < 0 {
        return Err("timeout must not be negative".to_string());
    }
    for pair in &request.env {
        let Some((key, _)) = pair.split_once('=') else {
            return Err(format!("environment entries need K=V, got {pair:?}"));
        };
        if key.trim().is_empty() {
            return Err("environment entries need a key".to_string());
        }
    }
    if request.headers.iter().any(|(key, _)| key.trim().is_empty()) {
        return Err("header names must not be empty".to_string());
    }

    let mut enabled = true;
    patch_server(name, |entry| {
        enabled = !entry
            .get("disabled")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        set_or_remove(entry, "transport", Value::String(transport.to_string()));
        set_or_remove(
            entry,
            "command",
            Value::Array(command.iter().cloned().map(Value::String).collect()),
        );
        set_or_remove(entry, "url", Value::String(request.url.trim().to_string()));
        set_or_remove(
            entry,
            "env",
            Value::Array(request.env.iter().cloned().map(Value::String).collect()),
        );
        set_or_remove(
            entry,
            "headers",
            serde_json::to_value(&request.headers).map_err(|error| error.to_string())?,
        );
        set_or_remove(entry, "timeoutMs", Value::Number(request.timeout_ms.into()));
        Ok(true)
    })?;
    Ok(mutation(name, enabled, &format!("updated {name}")))
}

/// Write one field, or remove it when it carries the config's default. The
/// config loader treats an absent field and an empty value the same way; not
/// writing empty keys keeps the file readable after a form round trip.
fn set_or_remove(entry: &mut serde_json::Map<String, Value>, key: &str, value: Value) {
    let empty = match &value {
        Value::String(text) => text.is_empty(),
        Value::Array(items) => items.is_empty(),
        Value::Object(items) => items.is_empty(),
        Value::Number(number) => number.as_i64() == Some(0),
        _ => false,
    };
    if empty {
        entry.remove(key);
    } else {
        entry.insert(key.to_string(), value);
    }
}

fn update_command(
    opt: &Options,
    args: &[String],
    stdout: &mut dyn Write,
    stderr: &mut dyn Write,
) -> i32 {
    let Some(name) = server_name(opt, args).map(str::to_string) else {
        let _ = writeln!(stderr, "agent-evolution mcp: update needs a server name");
        return EXIT_USAGE;
    };
    let mut command = opt.commands.clone();
    command.extend(opt.args.iter().cloned());
    let Some(env) = parse_env(&opt.env, stderr) else {
        return EXIT_USAGE;
    };
    let Some(headers) = parse_headers(&opt.headers, stderr) else {
        return EXIT_USAGE;
    };
    let request = McpUpdateRequest {
        name,
        transport: opt.transport.clone(),
        command,
        url: opt.url.clone(),
        env,
        headers,
        timeout_ms: opt.timeout_ms,
    };
    match update(&request) {
        Ok(reply) => {
            let _ = writeln!(stdout, "{}", reply.message);
            EXIT_OK
        }
        Err(message) => {
            let _ = writeln!(stderr, "agent-evolution mcp: {message}");
            EXIT_FAILURE
        }
    }
}

fn parse_env(pairs: &[String], stderr: &mut dyn Write) -> Option<Vec<String>> {
    for pair in pairs {
        if !pair.contains('=') {
            let _ = writeln!(stderr, "agent-evolution mcp: --env needs K=V, got {pair:?}");
            return None;
        }
    }
    Some(pairs.to_vec())
}

fn parse_headers(
    pairs: &[String],
    stderr: &mut dyn Write,
) -> Option<std::collections::BTreeMap<String, String>> {
    let mut headers = std::collections::BTreeMap::new();
    for pair in pairs {
        let Some((key, value)) = pair.split_once('=') else {
            let _ = writeln!(
                stderr,
                "agent-evolution mcp: --header needs K=V, got {pair:?}"
            );
            return None;
        };
        headers.insert(key.trim().to_string(), value.trim().to_string());
    }
    Some(headers)
}

fn servers_array(root: &mut Value) -> std::result::Result<&mut Vec<Value>, String> {
    let object = root
        .as_object_mut()
        .ok_or_else(|| "config.json is not an object".to_string())?;
    let mcp = object.entry("mcp".to_string()).or_insert_with(|| json!({}));
    if !mcp.is_object() {
        return Err("config.json: mcp is not an object".to_string());
    }
    let servers = mcp
        .as_object_mut()
        .expect("checked object")
        .entry("servers".to_string())
        .or_insert_with(|| json!([]));
    servers
        .as_array_mut()
        .ok_or_else(|| "config.json: mcp.servers is not an array".to_string())
}

fn patch_server(
    name: &str,
    edit: impl FnOnce(&mut serde_json::Map<String, Value>) -> std::result::Result<bool, String>,
) -> std::result::Result<(), String> {
    patch_root(|root| {
        let servers = servers_array(root)?;
        let Some(entry) = servers
            .iter_mut()
            .find(|server| server.get("name").and_then(Value::as_str) == Some(name))
        else {
            return Err(format!("no MCP server named {name:?}"));
        };
        let object = entry
            .as_object_mut()
            .ok_or_else(|| format!("mcp server {name:?} is not an object"))?;
        if !edit(object)? {
            return Err(format!("no change for {name:?}"));
        }
        Ok(())
    })
}

fn patch_root(
    edit: impl FnOnce(&mut Value) -> std::result::Result<(), String>,
) -> std::result::Result<(), String> {
    let path = config_path()?;
    let _lock = lock_config(&path)?;
    let raw = match std::fs::read(&path) {
        Ok(raw) => raw,
        Err(error) if error.kind() == io::ErrorKind::NotFound => b"{}".to_vec(),
        Err(error) => return Err(format!("read {}: {error}", path.display())),
    };
    let mut root: Value = serde_json::from_slice(&raw)
        .map_err(|error| format!("parse {}: {error}", path.display()))?;
    edit(&mut root)?;
    write_root(&path, &root)
}

fn write_root(path: &Path, root: &Value) -> std::result::Result<(), String> {
    let encoded = serde_json::to_vec_pretty(root).map_err(|error| error.to_string())?;
    let temp = path.with_extension(format!("json.{}.tmp", std::process::id()));
    {
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)
            .map_err(|error| format!("create {}: {error}", temp.display()))?;
        file.write_all(&encoded)
            .map_err(|error| format!("write {}: {error}", temp.display()))?;
        file.sync_all()
            .map_err(|error| format!("sync {}: {error}", temp.display()))?;
    }
    let loaded = match agent_evolution_config::Config::load(&temp) {
        Ok(loaded) => loaded,
        Err(error) => {
            let _ = std::fs::remove_file(&temp);
            return Err(format!("validate {}: {}", temp.display(), error.message()));
        }
    };
    if let Err(error) = loaded.validate() {
        let _ = std::fs::remove_file(&temp);
        return Err(format!("validate {}: {}", temp.display(), error.message()));
    }
    if path.exists() {
        let backup = path.with_extension("json.bak");
        let _ = std::fs::copy(path, &backup);
    }
    std::fs::rename(&temp, path).map_err(|error| format!("replace {}: {error}", path.display()))
}

fn lock_config(path: &Path) -> std::result::Result<std::fs::File, String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|error| format!("create {}: {error}", parent.display()))?;
    }
    let lock_path = path.with_extension("json.lock");
    let file = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(&lock_path)
        .map_err(|error| format!("open {}: {error}", lock_path.display()))?;
    file.lock()
        .map_err(|error| format!("lock {}: {error}", lock_path.display()))?;
    Ok(file)
}

/// Kept so `MutationReply` is constructed in one place if a caller needs it.
pub fn mutation(name: &str, enabled: bool, message: &str) -> MutationReply {
    MutationReply {
        name: name.to_string(),
        enabled,
        message: message.to_string(),
    }
}
