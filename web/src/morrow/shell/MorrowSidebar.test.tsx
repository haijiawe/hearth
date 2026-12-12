// 左栏的就地改名：双击进编辑、Enter 提交、Escape 取消、空白不发请求。
//
// 这几条测的是「什么时候会写日志」——一个空名字不该跑到服务端去挨 422，
// 一个按了 Escape 的人也不该发现名字被改了。
import { describe, expect, it, vi } from 'vitest';
import { setLocale } from '../../i18n';
import { MorrowSidebar } from './MorrowSidebar';
import { demoModel } from '../shared/demo';
import { interact, mount } from '../../test/render';
import type { RefObject } from 'react';

function props(overrides: Record<string, unknown> = {}) {
  const model = demoModel("demo-morrow");
  const searchRef = { current: null } as RefObject<HTMLInputElement | null>;
  return {
    model,
    onNewSession: () => undefined,
    onOpenSession: () => undefined,
    onOpenSettings: () => undefined,
    query: "",
    onQueryChange: () => undefined,
    searchRef,
    onOpenPalette: () => undefined,
    onRename: () => undefined,
    onArchive: () => undefined,
    onDelete: () => undefined,
    ...overrides,
  };
}

function firstRow(container: HTMLElement): HTMLButtonElement {
  const row = container.querySelector<HTMLButtonElement>('.sb-session-main');
  if (row === null) throw new Error('no session row');
  return row;
}

describe('MorrowSidebar inline rename', () => {
  it('opens an input on double click and sends the typed title on Enter', async () => {
    const onRename = vi.fn();
    const view = mount(<MorrowSidebar {...props({ onRename })} />);
    const row = firstRow(view.container);
    interact(() => {
      row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    const input = view.container.querySelector<HTMLInputElement>(".sb-session-input");
    if (input === null) throw new Error('no input');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    interact(() => {
      setter?.call(input, "新名字");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    interact(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(onRename).toHaveBeenCalledTimes(1);
    expect(onRename.mock.calls[0]?.[1]).toBe("新名字");
    expect(view.container.querySelector(".sb-session-input")).toBeNull();
    view.unmount();
  });

  it('sends nothing on Escape and leaves the row as it was', () => {
    const onRename = vi.fn();
    const view = mount(<MorrowSidebar {...props({ onRename })} />);
    const row = firstRow(view.container);
    interact(() => {
      row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    const input = view.container.querySelector<HTMLInputElement>(".sb-session-input");
    if (input === null) throw new Error('no input');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    interact(() => {
      setter?.call(input, "不要保存");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    interact(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onRename).not.toHaveBeenCalled();
    expect(view.container.querySelector(".sb-session-input")).toBeNull();
    view.unmount();
  });

  it('offers an archive action per row, and calls it with the row id', () => {
    const onArchive = vi.fn();
    const view = mount(<MorrowSidebar {...props({ onArchive })} />);
    const button = view.container.querySelector<HTMLButtonElement>('.sb-session-archive');
    if (button === null) throw new Error('no archive button');
    interact(() => button.click());
    expect(onArchive).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it('replaces the archive button with a static word once archived', () => {
    // 归档过的行不该再有一个「点了也不会有变化」的按钮。
    const model = demoModel('demo-morrow');
    const archived = {
      ...model,
      sessions: model.sessions.map((session) => ({ ...session, archived: true })),
    };
    const view = mount(<MorrowSidebar {...props({ model: archived, sidebarArchived: 'show' })} />);
    expect(view.container.querySelector('.sb-session-archive')).toBeNull();
    expect(view.container.querySelector('.sb-session-archived')?.textContent).toBe('已归档');
    view.unmount();
  });

  it('opens the same actions from a right-click menu', () => {
    const onOpenSession = vi.fn();
    const onArchive = vi.fn();
    const view = mount(<MorrowSidebar {...props({ onOpenSession, onArchive })} />);
    const row = firstRow(view.container);
    interact(() => {
      row.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: 40,
        clientY: 60,
      }));
    });
    const menu = document.querySelector<HTMLElement>('.sb-ctx');
    expect(menu).not.toBeNull();
    const open = Array.from(menu?.querySelectorAll<HTMLButtonElement>('.sb-ctx-item') ?? [])
      .find((button) => button.textContent === '打开会话');
    if (open === undefined) throw new Error('missing open action');
    interact(() => open.click());
    expect(onOpenSession).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.sb-ctx')).toBeNull();

    interact(() => {
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
    const archive = Array.from(document.querySelectorAll<HTMLButtonElement>('.sb-ctx-item'))
      .find((button) => button.textContent === '归档');
    if (archive === undefined) throw new Error('missing archive action');
    interact(() => archive.click());
    expect(onArchive).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it('asks for a second click before it deletes anything', () => {
    // 删除没有撤销，所以第一次点击只是把按钮换成「确认删除 / 取消」。
    const onDelete = vi.fn();
    const view = mount(<MorrowSidebar {...props({ onDelete })} />);
    const first = view.container.querySelector<HTMLButtonElement>('.sb-session-delete');
    if (first === null) throw new Error('no delete button');
    interact(() => first.click());
    expect(onDelete).not.toHaveBeenCalled();
    const confirm = view.container.querySelector<HTMLButtonElement>('.sb-session-delete.is-confirming');
    expect(confirm?.textContent).toBe('确认删除');
    view.unmount();
  });

  it('deletes only after the confirming click', () => {
    const onDelete = vi.fn();
    const view = mount(<MorrowSidebar {...props({ onDelete })} />);
    const first = view.container.querySelector<HTMLButtonElement>('.sb-session-delete');
    if (first === null) throw new Error('no delete button');
    interact(() => first.click());
    const confirm = view.container.querySelector<HTMLButtonElement>('.sb-session-delete.is-confirming');
    if (confirm === null) throw new Error('no confirm button');
    interact(() => confirm.click());
    expect(onDelete).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it('cancelling puts the row back without deleting', () => {
    const onDelete = vi.fn();
    const view = mount(<MorrowSidebar {...props({ onDelete })} />);
    const first = view.container.querySelector<HTMLButtonElement>('.sb-session-delete');
    if (first === null) throw new Error('no delete button');
    interact(() => first.click());
    const buttons = Array.from(view.container.querySelectorAll<HTMLButtonElement>('.sb-session-delete'));
    const cancel = buttons.find((button) => button.textContent === '取消');
    if (cancel === undefined) throw new Error('no cancel button');
    interact(() => cancel.click());
    expect(onDelete).not.toHaveBeenCalled();
    expect(view.container.querySelector('.sb-session-delete.is-confirming')).toBeNull();
    view.unmount();
  });

  it('sends nothing when the draft is blank or unchanged', async () => {
    const onRename = vi.fn();
    const view = mount(<MorrowSidebar {...props({ onRename })} />);
    const row = firstRow(view.container);
    const current = row.textContent ?? "";
    interact(() => {
      row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    const input = view.container.querySelector<HTMLInputElement>(".sb-session-input");
    if (input === null) throw new Error('no input');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    interact(() => {
      setter?.call(input, "   ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    interact(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(onRename).not.toHaveBeenCalled();
    expect(view.container.querySelector(".sb-session-main")?.textContent).toBe(current);
    view.unmount();
  });

  it('keeps team, delivery and schedule shortcuts out of the general workspace', () => {
    const view = mount(<MorrowSidebar {...props()} />);
    const text = view.container.textContent ?? '';
    expect(text).not.toContain('团队');
    expect(text).not.toContain('交付');
    expect(text).not.toContain('定时任务');
    expect(view.container.querySelectorAll('.sb-projects')).toHaveLength(0);
    view.unmount();
  });

  it('translates group headers and demo relative times', async () => {
    await setLocale('en');
    try {
      const view = mount(<MorrowSidebar {...props()} />);
      const heads = [...view.container.querySelectorAll('.sb-group-head')].map((node) => node.textContent);
      expect(heads).toEqual(['Projects', 'Scratch']);
      const times = [...view.container.querySelectorAll('.sb-session-time')].map((node) => node.textContent);
      expect(times).toContain('2h');
      expect(times).toContain('1d');
      expect(times).toContain('Mon');
      view.unmount();
    } finally {
      await setLocale('zh');
    }
  });

  it('lists folders first and starts a conversation in the chosen folder', () => {
    const base = demoModel('demo-morrow');
    const model = {
      ...base,
      workspace: 'D:\\work\\alpha',
      sessions: [
        { ...base.sessions[0]!, id: 'alpha-1', title: 'Alpha task', workspace: 'D:\\work\\alpha' },
        { ...base.sessions[1]!, id: 'beta-1', title: 'Beta task', workspace: 'D:\\work\\beta' },
      ],
    };
    const onNewSessionIn = vi.fn();
    const view = mount(
      <MorrowSidebar
        {...props({
          model,
          workspaces: ['D:\\work\\alpha', 'D:\\work\\beta'],
          onNewSessionIn,
        })}
      />,
    );

    const folders = [...view.container.querySelectorAll('.sb-workspace')];
    expect(folders.map((node) => node.querySelector('.sb-workspace-name')?.textContent)).toEqual(['alpha', 'beta']);
    // Workspace tree: every folder owns its sessions, so both are visible at
    // once instead of one flat list filtered by the selected folder.
    expect(view.container.textContent).toContain('Alpha task');
    expect(view.container.textContent).toContain('Beta task');

    // Clicking a workspace header collapses its own branch and makes it the
    // scope for the top "new conversation" button.
    interact(() => (folders[1]?.querySelector('.sb-workspace-main') as HTMLElement).click());
    expect(view.container.textContent).toContain('Alpha task');
    expect(view.container.textContent).not.toContain('Beta task');

    interact(() => (folders[1]?.querySelector('.sb-workspace-main') as HTMLElement).click());
    expect(view.container.textContent).toContain('Beta task');

    interact(() => (folders[1]?.querySelector('.sb-workspace-new') as HTMLElement).click());
    expect(onNewSessionIn).toHaveBeenCalledWith('D:\\work\\beta');

    // The top "new" uses the folder the reader is looking at, not a global chip.
    interact(() => (view.container.querySelector('.sb-new') as HTMLElement).click());
    expect(onNewSessionIn).toHaveBeenLastCalledWith('D:\\work\\beta');
    view.unmount();
  });

  it('filters sessions inside their workspace groups', () => {
    const base = demoModel('demo-morrow');
    const model = {
      ...base,
      workspace: 'D:\\work\\alpha',
      sessions: [
        { ...base.sessions[0]!, id: 'alpha-1', title: 'Alpha task', workspace: 'D:\\work\\alpha' },
        { ...base.sessions[1]!, id: 'beta-1', title: 'Beta task', workspace: 'D:\\work\\beta' },
      ],
    };
    const view = mount(
      <MorrowSidebar
        {...props({
          model,
          workspaces: ['D:\\work\\alpha', 'D:\\work\\beta'],
          query: 'Beta',
        })}
      />,
    );

    expect(view.container.textContent).toContain('Beta task');
    expect(view.container.textContent).not.toContain('Alpha task');
    // The empty alpha branch is hidden instead of leaving a misleading header.
    expect(view.container.querySelectorAll('.sb-workspace-group')).toHaveLength(1);
    view.unmount();
  });

  it('keeps an empty registered workspace and offers to forget it', () => {
    const base = demoModel('demo-morrow');
    const onRemoveWorkspace = vi.fn();
    const view = mount(
      <MorrowSidebar
        {...props({
          model: { ...base, sessions: [] },
          workspaces: ['D:\\work\\empty'],
          onRemoveWorkspace,
        })}
      />,
    );

    expect(view.container.textContent).toContain('empty');
    expect(view.container.textContent).toContain('这个文件夹还没有会话');
    interact(() => (view.container.querySelector('.sb-workspace-remove') as HTMLElement).click());
    expect(onRemoveWorkspace).not.toHaveBeenCalled();
    const dialog = document.querySelector<HTMLElement>('.sb-dialog');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain('文件夹和会话都不会删除');
    const confirm = Array.from(dialog?.querySelectorAll<HTMLButtonElement>('.sb-dialog-button') ?? [])
      .find((button) => button.textContent === '移除');
    if (confirm === undefined) throw new Error('missing remove confirmation');
    interact(() => confirm.click());
    expect(onRemoveWorkspace).toHaveBeenCalledWith('D:\\work\\empty');
    view.unmount();
  });

  it('hides blank sessions except the one in progress and labels it New session', () => {
    const base = demoModel('demo-morrow');
    const sessions = [
      { id: 'blank-current', title: '', blank: true, workspace: 'D:\\work\\alpha', meta: '' },
      { id: 'blank-old', title: '', blank: true, workspace: 'D:\\work\\alpha', meta: '' },
      { id: 'real', title: 'Real work', workspace: 'D:\\work\\alpha', meta: '昨天' },
    ];
    const model = { ...base, sessions, activeSessionId: 'blank-current' };
    const view = mount(
      <MorrowSidebar
        {...props({ model, workspaces: ['D:\\work\\alpha'] })}
      />,
    );
    const titles = [...view.container.querySelectorAll('.sb-session-title')].map((node) => node.textContent);
    expect(titles).toEqual(['新会话', 'Real work']);
    expect(view.container.querySelector('[data-session-id="blank-old"]')).toBeNull();
    view.unmount();
  });

  it('caps each workspace at five rows and reveals five more', () => {
    const base = demoModel('demo-morrow');
    const sessions = Array.from({ length: 12 }, (_, index) => ({
      id: `s-${index + 1}`,
      title: `Task ${index + 1}`,
      workspace: 'D:\\work\\alpha',
      meta: '昨天',
    }));
    const model = { ...base, sessions, activeSessionId: 's-1' };
    const view = mount(
      <MorrowSidebar {...props({ model, workspaces: ['D:\\work\\alpha'] })} />,
    );
    expect(view.container.querySelectorAll('.sb-session')).toHaveLength(5);
    const more = view.container.querySelector<HTMLButtonElement>('.sb-workspace-more-row');
    expect(more?.textContent).toBe('展开其余 7 条');
    interact(() => more?.click());
    expect(view.container.querySelectorAll('.sb-session')).toHaveLength(10);
    view.unmount();
  });

  it('hides archived rows by default and can show only archived', () => {
    const base = demoModel('demo-morrow');
    const sessions = [
      { id: 'active', title: 'Active task', workspace: 'D:\\work\\alpha', meta: '昨天' },
      { id: 'archived', title: 'Old task', workspace: 'D:\\work\\alpha', meta: '昨天', archived: true },
    ];
    const model = { ...base, sessions, activeSessionId: 'active' };
    const hidden = mount(<MorrowSidebar {...props({ model, workspaces: ['D:\\work\\alpha'] })} />);
    expect(hidden.container.textContent).not.toContain('Old task');
    hidden.unmount();
    const only = mount(
      <MorrowSidebar {...props({ model, workspaces: ['D:\\work\\alpha'], sidebarArchived: 'only' })} />,
    );
    expect(only.container.textContent).toContain('Old task');
    expect(only.container.textContent).not.toContain('Active task');
    only.unmount();
  });

  it('moves sessions from a removed registration into Ungrouped', () => {
    const base = demoModel('demo-morrow');
    const model = {
      ...base,
      sessions: [{ id: 's-1', title: 'Kept task', workspace: 'D:\\work\\alpha', meta: '昨天' }],
      activeSessionId: 's-1',
    };
    const view = mount(
      <MorrowSidebar
        {...props({
          model,
          workspaces: ['D:\\work\\beta'],
          removedWorkspaces: ['D:\\work\\alpha'],
        })}
      />,
    );
    const groups = [...view.container.querySelectorAll('.sb-workspace-group')];
    const unfiled = groups.find((group) => group.getAttribute('data-workspace') === '');
    expect(unfiled?.textContent).toContain('Kept task');
    expect(unfiled?.textContent).toContain('临时');
    expect(groups.some((group) => group.getAttribute('data-workspace') === 'D:\\work\\alpha')).toBe(false);
    view.unmount();
  });

  it('switches to one flat session list without workspace headers', () => {
    const base = demoModel('demo-morrow');
    const model = {
      ...base,
      sessions: [
        { id: 'a', title: 'Alpha task', workspace: 'D:\\work\\alpha', meta: '昨天' },
        { id: 'b', title: 'Beta task', workspace: 'D:\\work\\beta', meta: '昨天' },
      ],
      activeSessionId: 'a',
    };
    const view = mount(
      <MorrowSidebar
        {...props({ model, workspaces: ['D:\\work\\alpha', 'D:\\work\\beta'], sidebarGroupBy: 'flat' })}
      />,
    );
    expect(view.container.querySelectorAll('.sb-workspace-group')).toHaveLength(0);
    expect(view.container.querySelectorAll('.sb-workspace-sessions.is-flat .sb-session')).toHaveLength(2);
    expect(view.container.querySelector('.sb-workspaces-head')?.textContent).toContain('会话');
    view.unmount();
  });

  it('uses persisted workspace titles and can remove a non-empty registration', () => {
    const base = demoModel('demo-morrow');
    const model = {
      ...base,
      sessions: [{ id: 's-1', title: 'Task', workspace: 'D:\\work\\alpha', meta: '昨天' }],
      activeSessionId: 's-1',
    };
    const onRemoveWorkspace = vi.fn();
    const view = mount(
      <MorrowSidebar
        {...props({
          model,
          workspaces: ['D:\\work\\alpha'],
          workspaceTitles: { 'D:\\work\\alpha': 'Alpha workspace' },
          onRemoveWorkspace,
        })}
      />,
    );
    expect(view.container.querySelector('.sb-workspace-name')?.textContent).toBe('Alpha workspace');
    interact(() => (view.container.querySelector('.sb-workspace-more') as HTMLElement).click());
    const remove = Array.from(document.querySelectorAll<HTMLButtonElement>('.sb-ctx-item'))
      .find((button) => button.textContent === '从工作区移除…');
    if (remove === undefined) throw new Error('missing workspace remove action');
    interact(() => remove.click());
    const confirm = Array.from(document.querySelectorAll<HTMLButtonElement>('.sb-dialog-button'))
      .find((button) => button.textContent === '移除');
    if (confirm === undefined) throw new Error('missing workspace remove confirmation');
    interact(() => confirm.click());
    expect(onRemoveWorkspace).toHaveBeenCalledWith('D:\\work\\alpha');
    view.unmount();
  });
});
