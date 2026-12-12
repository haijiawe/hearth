// Derived from youyuwangzi0001/Morrow@1cc508d (MIT). See ../LICENSE.
//
// 段内联：粗体、行内代码、链接。三种，其余原样。不做 HTML。
//
// 为什么单独一个文件：对话流（MorrowConversation）与画布文档页（MorrowDocPage）
// 都要渲染 markdown 的段内语法，各自写一份的时候改一处不会影响另一处——
// 两份一模一样的东西迟早会走散。抽出来之后它们只有一个实现。
import type { JSX } from 'react';
import { t as ui } from '../../i18n';

/** A file reference the reader can open: `path` is workspace-relative. */
export interface InlineFileTarget {
  path: string;
  line?: number;
}

/**
 * One token that looks like a file, not like prose. Extensions are deliberately
 * required: a bare word with a slash is often a URL or a command, and turning
 * it into a dead button is worse than leaving it as text.
 */
function fileTarget(raw: string): InlineFileTarget | null {
  const value = raw.trim();
  if (value === '' || /\s/.test(value) || /^https?:/i.test(value)) return null;
  const match = /^(.*?)(?::(\d+))?$/.exec(value);
  const path = match?.[1] ?? '';
  if (!/\.[\p{L}][\p{L}\p{N}]{0,7}$/u.test(path)) return null;
  const line = match?.[2] === undefined ? undefined : Number(match[2]);
  return line === undefined ? { path } : { path, line };
}

// Markdown first, bare file token last. The lookarounds keep a path inside a
// URL or a longer identifier from becoming a second link.
const INLINE_PATTERN =
  /(\*\*([^*]+)\*\*)|(`([^`]+)`)|(\[([^\]]+)\]\((https?:[^)\s]+)\))|(?<![A-Za-z0-9_./\\-])((?:[A-Za-z]:[\\/]|\.{1,2}[\\/]|[\\/])?[A-Za-z0-9_@+~.-]+(?:[\\/][A-Za-z0-9_@+~.-]+)*\.[A-Za-z][A-Za-z0-9]{0,7}(?::\d+)?)(?![A-Za-z0-9_/\\-])/g;

/**
 * 把一段纯文本切成 React 节点。`keyPrefix` 只用来生成稳定的 key：
 * 调用方传自己在那一屏里的位置，别传索引，否则同一段文字在两处会撞 key。
 *
 * `onFile` 只由会话流传入：文件引用是「打开工作台里的那一行」，不是文档页
 * 的导航。没有这个回调时，路径仍然是普通文本或行内代码。
 */
export function inline(
  text: string,
  keyPrefix: string,
  onFile?: (target: InlineFileTarget) => void,
): JSX.Element[] {
  const out: JSX.Element[] = [];
  let cursor = 0;
  let index = 0;
  for (const match of text.matchAll(INLINE_PATTERN)) {
    const at = match.index ?? 0;
    if (at > cursor) out.push(<span key={keyPrefix + '-t' + String(index++)}>{text.slice(cursor, at)}</span>);
    const bold = match[2];
    const code = match[4];
    const linkText = match[6];
    const linkHref = match[7];
    const bare = match[8];
    if (bold !== undefined) {
      out.push(<strong key={keyPrefix + '-b' + String(index++)}>{bold}</strong>);
    } else if (code !== undefined) {
      const target = onFile === undefined ? null : fileTarget(code);
      if (target === null || onFile === undefined) {
        out.push(<code key={keyPrefix + '-c' + String(index++)} className="mo-inline-code">{code}</code>);
      } else {
        out.push(
          <button
            key={keyPrefix + '-f' + String(index++)}
            type="button"
            className="mo-inline-file mo-inline-file-code"
            title={ui('morrow.chat.openFile', { v1: code })}
            onClick={() => {
              onFile(target);
            }}
          >{code}</button>,
        );
      }
    } else if (linkText !== undefined && linkHref !== undefined) {
      out.push(
        <a key={keyPrefix + '-a' + String(index++)} href={linkHref} target="_blank" rel="noreferrer noopener">
          {linkText}
        </a>,
      );
    } else if (bare !== undefined) {
      const target = onFile === undefined ? null : fileTarget(bare);
      if (target === null || onFile === undefined) {
        out.push(<span key={keyPrefix + '-t' + String(index++)}>{bare}</span>);
      } else {
        out.push(
          <button
            key={keyPrefix + '-f' + String(index++)}
            type="button"
            className="mo-inline-file"
            title={ui('morrow.chat.openFile', { v1: bare })}
            onClick={() => {
              onFile(target);
            }}
          >{bare}</button>,
        );
      }
    }
    cursor = at + match[0].length;
  }
  if (cursor < text.length) out.push(<span key={keyPrefix + '-t' + String(index++)}>{text.slice(cursor)}</span>);
  return out;
}
