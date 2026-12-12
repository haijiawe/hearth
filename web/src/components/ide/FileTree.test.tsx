import { afterEach, describe, expect, it, vi } from 'vitest';
import { FileTree } from './FileTree';
import type { DirState } from '../../state/workspace/workbench';
import { interact, mount } from '../../test/render';

function dir(entries: { name: string; kind: 'file' | 'dir'; size: number }[]): DirState {
  return {
    listing: { path: '', entries },
    loading: false,
    error: null,
  };
}

function render(onOpenFile = vi.fn()) {
  const dirs: Record<string, DirState> = {
    '': dir([
      { name: 'src', kind: 'dir', size: 0 },
      { name: 'readme.md', kind: 'file', size: 20 },
    ]),
    src: {
      listing: {
        path: 'src',
        entries: [{ name: 'main.ts', kind: 'file', size: 12 }],
      },
      loading: false,
      error: null,
    },
  };
  const view = mount(
    <FileTree
      dirs={dirs}
      expanded={['src']}
      activePath={null}
      onToggleDir={() => {}}
      onOpenFile={onOpenFile}
    />,
  );
  return { view, onOpenFile };
}

afterEach(() => {
  document.querySelectorAll('.wb-ctx').forEach((node) => node.remove());
});

describe('FileTree context menu', () => {
  it('opens a file from its right-click menu', () => {
    const { view, onOpenFile } = render();
    const file = view.container.querySelector<HTMLButtonElement>(
      '.wb-row-file[data-wb-path="src/main.ts"]',
    );
    if (file === null) throw new Error('missing file row');
    interact(() => {
      file.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: 30,
        clientY: 40,
      }));
    });
    const menu = document.querySelector<HTMLElement>('.wb-ctx');
    expect(menu).not.toBeNull();
    const open = Array.from(menu?.querySelectorAll<HTMLButtonElement>('.wb-ctx-item') ?? [])
      .find((button) => button.textContent === '打开');
    if (open === undefined) throw new Error('missing open action');
    interact(() => open.click());
    expect(onOpenFile).toHaveBeenCalledWith('src/main.ts');
    expect(document.querySelector('.wb-ctx')).toBeNull();
    view.unmount();
  });

  it('offers expand / collapse for a directory and never opens it as a file', () => {
    const onOpenFile = vi.fn();
    const onToggleDir = vi.fn();
    const dirs: Record<string, DirState> = {
      '': dir([{ name: 'src', kind: 'dir', size: 0 }]),
    };
    const next = mount(
      <FileTree
        dirs={dirs}
        expanded={[]}
        activePath={null}
        onToggleDir={onToggleDir}
        onOpenFile={onOpenFile}
      />,
    );
    const folder = next.container.querySelector<HTMLButtonElement>('.wb-row-dir[title="src"]');
    if (folder === null) throw new Error('missing dir row');
    interact(() => {
      folder.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
      }));
    });
    const labels = Array.from(document.querySelectorAll<HTMLButtonElement>('.wb-ctx-item'))
      .map((button) => button.textContent);
    expect(labels).toEqual(['展开', '复制路径']);
    const expand = Array.from(document.querySelectorAll<HTMLButtonElement>('.wb-ctx-item'))
      .find((button) => button.textContent === '展开');
    if (expand === undefined) throw new Error('missing expand action');
    interact(() => expand.click());
    expect(onToggleDir).toHaveBeenCalledWith('src');
    expect(onOpenFile).not.toHaveBeenCalled();
    next.unmount();
  });
});
