// 段内联只有一份实现：对话流与画布文档页共用它。
// 这个文件存在的理由就是「别写两遍」，所以测试钉的是语法本身，不是某个调用方。
import { describe, expect, it, vi } from 'vitest';
import { inline } from './inline';
import type { InlineFileTarget } from './inline';
import { interact, mount } from '../../test/render';

function render(text: string, onFile?: (target: InlineFileTarget) => void) {
  const view = mount(<p>{inline(text, 'k', onFile)}</p>);
  return view;
}

describe('inline', () => {
  it('turns **bold** into a strong element', () => {
    const view = render('普通 **加粗** 普通');
    expect(view.container.querySelector('strong')?.textContent).toBe('加粗');
    view.unmount();
  });

  it('turns `code` into a code element with the shared class', () => {
    const view = render('用 `--gold` 铺色');
    const code = view.container.querySelector('code');
    expect(code?.textContent).toBe('--gold');
    expect(code?.className).toBe('mo-inline-code');
    view.unmount();
  });

  it('turns a link into an anchor that cannot leak the referrer', () => {
    const view = render('见 [文档](https://example.com/x)');
    const anchor = view.container.querySelector('a');
    expect(anchor?.getAttribute('href')).toBe('https://example.com/x');
    expect(anchor?.getAttribute('rel')).toContain('noreferrer');
    expect(anchor?.getAttribute('target')).toBe('_blank');
    view.unmount();
  });

  it('leaves text with no markup exactly as it was', () => {
    const view = render('一句没有任何标记的话');
    expect(view.container.textContent).toBe('一句没有任何标记的话');
    expect(view.container.querySelector('strong')).toBeNull();
    expect(view.container.querySelector('code')).toBeNull();
    view.unmount();
  });

  it('does not treat a relative link as a link: only http(s) is honoured', () => {
    // 一个相对路径在预览里没有可解析的基，画成 <a> 就是点了没反应。
    const view = render('见 [本地](./docs/x.md)');
    expect(view.container.querySelector('a')).toBeNull();
    expect(view.container.textContent).toContain('[本地](./docs/x.md)');
    view.unmount();
  });

  it('leaves an unbalanced backtick as text instead of swallowing the rest', () => {
    const view = render('一个 ` 没有配对的反引号');
    expect(view.container.querySelector('code')).toBeNull();
    expect(view.container.textContent).toBe('一个 ` 没有配对的反引号');
    view.unmount();
  });

  it('turns a backticked file path into a button with its line number', () => {
    const onFile = vi.fn();
    const view = render('看 `src/App.tsx:42`', onFile);
    const button = view.container.querySelector<HTMLButtonElement>('button.mo-inline-file');
    expect(button?.textContent).toBe('src/App.tsx:42');
    if (button === null) throw new Error('missing file button');
    interact(() => button.click());
    expect(onFile).toHaveBeenCalledWith({ path: 'src/App.tsx', line: 42 });
    view.unmount();
  });

  it('links a bare path even when Chinese text touches it', () => {
    const onFile = vi.fn();
    const view = render('修改web/src/App.tsx后重跑', onFile);
    const button = view.container.querySelector<HTMLButtonElement>('button.mo-inline-file');
    expect(button?.textContent).toBe('web/src/App.tsx');
    if (button === null) throw new Error('missing bare file button');
    interact(() => button.click());
    expect(onFile).toHaveBeenCalledWith({ path: 'web/src/App.tsx' });
    view.unmount();
  });

  it('does not turn a URL or a command flag into a file', () => {
    const onFile = vi.fn();
    const view = render('https://example.com/a.ts 和 --gold', onFile);
    expect(view.container.querySelector('button.mo-inline-file')).toBeNull();
    view.unmount();
  });
});
