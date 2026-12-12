// The capability admin is the only place in Settings that writes skills and
// MCP entries. These tests hold the operational contracts: a write is not
// "done" until its refresh lands, deletion needs a second click, and long lists
// stay searchable and windowed instead of becoming one unbounded page.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { interact, mount, typeInto, waitFor, type Mounted } from '../../test/render';
import { CapabilityAdmin, type CapabilityAdminClient } from './CapabilityAdmin';
import type {
  McpEntry,
  McpReport,
  MutationReply,
  SkillDetail,
  SkillEntry,
  SkillRootsUpdateRequest,
  SkillsReport,
} from '../../api/control/capabilityAdmin';

let live: Mounted | null = null;

afterEach(() => {
  live?.unmount();
  live = null;
});

function skill(index: number, enabled = true): SkillEntry {
  const name = `skill-${index}`;
  return {
    name,
    description: `Capability number ${index}`,
    root: 'D:\\skills',
    dir: `D:\\skills\\${name}`,
    path: `D:\\skills\\${name}\\SKILL.md`,
    enabled,
  };
}

function skills(count: number): SkillsReport {
  return {
    roots: ['D:\\skills'],
    skills: Array.from({ length: count }, (_, index) => skill(index + 1, index % 2 === 0)),
  };
}

function skillDetail(name: string): SkillDetail {
  return {
    name,
    description: `Capability number ${name.replace('skill-', '')}`,
    body: '# Body\n\nKeep this.',
    root: 'D:\\skills',
    dir: `D:\\skills\\${name}`,
    path: `D:\\skills\\${name}\\SKILL.md`,
    enabled: true,
  };
}

function mcpServer(name: string, enabled = true): McpEntry {
  return {
    name,
    transport: 'stdio',
    command: ['npx', '-y', name],
    url: '',
    env: [],
    headers: {},
    timeoutMs: 0,
    enabled,
    complete: true,
    problem: '',
  };
}

function mcp(names: string[]): McpReport {
  return { servers: names.map((name) => mcpServer(name)) };
}

function reply(name: string, enabled = false, message = ''): MutationReply {
  return { name, enabled, message };
}

function stub(overrides: Partial<CapabilityAdminClient> = {}): CapabilityAdminClient {
  return {
    skills: vi.fn(async () => skills(2)),
    skill: vi.fn(async (name) => skillDetail(name)),
    setSkillEnabled: vi.fn(async (name) => reply(name, false)),
    updateSkill: vi.fn(async (name) => reply(name, true)),
    updateSkillRoots: vi.fn(async (request: SkillRootsUpdateRequest) => ({
      roots: request.roots,
      skills: skills(2).skills,
    })),
    installSkill: vi.fn(async () => reply('installed', true)),
    mcpServers: vi.fn(async () => mcp(['alpha', 'beta'])),
    setMcpEnabled: vi.fn(async (name) => reply(name, false)),
    updateMcp: vi.fn(async (name) => reply(name, true)),
    installMcp: vi.fn(async () => reply('installed', true)),
    removeMcp: vi.fn(async (name) => reply(name, false)),
    ...overrides,
  };
}

async function loadSkills(container: HTMLElement): Promise<void> {
  const button = Array.from(container.querySelectorAll('button')).find(
    (node) => (node.textContent || '').trim() === '读取技能列表',
  );
  if (button === undefined) throw new Error('no skill load button');
  interact(() => button.click());
  await waitFor(() => container.querySelector('.settings-admin-card') !== null);
}

async function loadMcp(container: HTMLElement): Promise<void> {
  const button = Array.from(container.querySelectorAll('button')).find(
    (node) => (node.textContent || '').trim() === '读取 MCP 列表',
  );
  if (button === undefined) throw new Error('no MCP load button');
  interact(() => button.click());
  await waitFor(() => container.querySelector('.settings-admin-card-mcp') !== null);
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (cause: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

describe('CapabilityAdmin', () => {
  it('loads the disk list as soon as the skills panel mounts', async () => {
    const client = stub({ skills: vi.fn(async () => skills(2)) });
    live = mount(<CapabilityAdmin only="skills" client={client} />);
    await waitFor(
      () => live!.container.querySelector('[data-testid="settings-skills-summary"]') !== null,
    );
    expect(client.skills).toHaveBeenCalledTimes(1);
    expect(live.container.querySelector('[data-testid="settings-skill-edit-skill-1"]')).not.toBeNull();
  });

  it('filters long skill lists and keeps the visible window explicit', async () => {
    const client = stub({ skills: vi.fn(async () => skills(30)) });
    live = mount(<CapabilityAdmin client={client} />);
    await loadSkills(live.container);

    expect(live.container.querySelectorAll('.settings-admin-card')).toHaveLength(12);
    expect(live.container.querySelector('[data-testid="settings-skills-limit"]')?.textContent)
      .toBe('显示 12 / 30 个');
    expect(live.container.querySelector('[data-testid="settings-skills-more"]')?.textContent)
      .toContain('剩余 18 个');

    interact(() => (live!.container.querySelector('[data-testid="settings-skills-more"]') as HTMLElement).click());
    expect(live.container.querySelectorAll('.settings-admin-card')).toHaveLength(24);

    typeInto(
      live.container.querySelector('[data-testid="settings-skills-search"]') as HTMLInputElement,
      'skill-1',
    );
    expect(live.container.querySelectorAll('.settings-admin-card')).toHaveLength(11);
    expect(live.container.querySelector('[data-testid="settings-skills-limit"]')?.textContent)
      .toBe('显示 11 / 11 个');

    typeInto(
      live.container.querySelector('[data-testid="settings-skills-search"]') as HTMLInputElement,
      'no-such-skill',
    );
    expect(live.container.querySelector('[data-testid="settings-skills-nomatch"]')).not.toBeNull();
    const clear = Array.from(live.container.querySelectorAll('button')).find(
      (node) => (node.textContent || '').trim() === '清除搜索',
    );
    if (clear === undefined) throw new Error('no clear search button');
    interact(() => clear.click());
    expect(live.container.querySelectorAll('.settings-admin-card')).toHaveLength(12);
  });

  it('keeps buttons disabled until the post-write refresh completes', async () => {
    const refresh = deferred<SkillsReport>();
    const initial = skills(2);
    const refreshed = {
      roots: initial.roots,
      skills: [skill(1, false), skill(2, true)],
    };
    const client = stub({
      skills: vi
        .fn<CapabilityAdminClient['skills']>()
        .mockResolvedValueOnce(initial)
        .mockImplementationOnce(() => refresh.promise),
      setSkillEnabled: vi.fn(async (name) => reply(name, false, '已停用 ' + name)),
    });
    live = mount(<CapabilityAdmin client={client} />);
    await loadSkills(live.container);

    const action = () =>
      live!.container.querySelector('[data-testid="settings-skill-toggle-skill-1"]') as HTMLButtonElement;
    interact(() => action().click());
    await waitFor(() => (action().textContent || '').includes('处理中'));

    // The POST has answered, but skills() is still in flight. Releasing the
    // buttons here would let the operator toggle a row the list has not
    // confirmed yet.
    expect(action().disabled).toBe(true);
    expect(live.container.querySelector('.settings-capability-admin')?.getAttribute('aria-busy'))
      .toBe('true');

    refresh.resolve(refreshed);
    await waitFor(() => (action().textContent || '').includes('启用'));
    expect(action().disabled).toBe(false);
    expect(client.setSkillEnabled).toHaveBeenCalledWith('skill-1', false);
  });

  it('does not delete an MCP entry until the confirmation is clicked', async () => {
    const client = stub({
      mcpServers: vi
        .fn<CapabilityAdminClient['mcpServers']>()
        .mockResolvedValueOnce(mcp(['alpha', 'beta']))
        .mockResolvedValueOnce(mcp(['beta'])),
    });
    live = mount(<CapabilityAdmin client={client} />);
    await loadMcp(live.container);

    interact(() =>
      (live!.container.querySelector('[data-testid="settings-mcp-delete-alpha"]') as HTMLElement).click(),
    );
    expect(client.removeMcp).not.toHaveBeenCalled();
    expect(live.container.querySelector('[data-testid="settings-mcp-confirm-alpha"]')).not.toBeNull();

    interact(() =>
      (live!.container.querySelector('[data-testid="settings-mcp-remove-alpha"]') as HTMLElement).click(),
    );
    await waitFor(() => vi.mocked(client.removeMcp).mock.calls.length === 1);
    await waitFor(() => live!.container.querySelector('[data-testid="settings-mcp-confirm-alpha"]') === null);
    expect(client.removeMcp).toHaveBeenCalledWith('alpha');
  });

  it('cancels a delete without writing', async () => {
    const client = stub();
    live = mount(<CapabilityAdmin client={client} />);
    await loadMcp(live.container);

    interact(() =>
      (live!.container.querySelector('[data-testid="settings-mcp-delete-alpha"]') as HTMLElement).click(),
    );
    const cancel = Array.from(
      live.container.querySelectorAll('[data-testid="settings-mcp-confirm-alpha"] button'),
    ).find((node) => (node.textContent || '').trim() === '取消');
    if (cancel === undefined) throw new Error('no cancel button');
    interact(() => (cancel as HTMLElement).click());

    expect(client.removeMcp).not.toHaveBeenCalled();
    expect(live.container.querySelector('[data-testid="settings-mcp-delete-alpha"]')).not.toBeNull();
  });

  it('reports a failed refresh and releases the controls', async () => {
    const client = stub({
      skills: vi.fn(async () => {
        throw new Error('skills_read_failed: permission denied');
      }),
    });
    live = mount(<CapabilityAdmin client={client} />);
    const button = Array.from(live.container.querySelectorAll('button')).find(
      (node) => (node.textContent || '').trim() === '读取技能列表',
    );
    if (button === undefined) throw new Error('no skill load button');
    interact(() => button.click());

    await waitFor(() => live!.container.textContent?.includes('skills_read_failed') === true);
    expect(live.container.querySelector('[role="alert"]')?.textContent)
      .toBe('skills_read_failed: permission denied');
    expect((button as HTMLButtonElement).disabled).toBe(false);
  });

  it('edits a skill body and waits for the refreshed list', async () => {
    const client = stub();
    live = mount(<CapabilityAdmin client={client} />);
    await loadSkills(live.container);

    interact(() =>
      (live!.container.querySelector('[data-testid="settings-skill-edit-skill-1"]') as HTMLElement).click(),
    );
    const editor = live.container.querySelector('[data-testid="settings-skill-editor"]');
    expect(editor).not.toBeNull();
    await waitFor(() => vi.mocked(client.skill).mock.calls.length === 1);
    const description = live.container.querySelector(
      '[data-testid="settings-skill-editor-description"]',
    ) as HTMLTextAreaElement;
    await waitFor(() => description.disabled === false);
    typeInto(description, 'Updated capability description');
    typeInto(
      live.container.querySelector('[data-testid="settings-skill-editor-body"]') as HTMLTextAreaElement,
      '# New body\n\nEdited in the panel.',
    );
    interact(() =>
      (live!.container.querySelector('[data-testid="settings-skill-editor-save"]') as HTMLElement).click(),
    );

    await waitFor(() => vi.mocked(client.updateSkill).mock.calls.length === 1);
    expect(client.updateSkill).toHaveBeenCalledWith('skill-1', {
      description: 'Updated capability description',
      body: '# New body\n\nEdited in the panel.',
    });
    await waitFor(() => vi.mocked(client.skills).mock.calls.length === 2);
    await waitFor(() => live!.container.querySelector('[data-testid="settings-skill-editor"]') === null);
  });

  it('renames a skill together with its directory and body', async () => {
    const client = stub();
    live = mount(<CapabilityAdmin client={client} />);
    await loadSkills(live.container);
    interact(() =>
      (live!.container.querySelector('[data-testid="settings-skill-edit-skill-1"]') as HTMLElement).click(),
    );
    await waitFor(() => vi.mocked(client.skill).mock.calls.length === 1);
    const name = live.container.querySelector(
      '[data-testid="settings-skill-editor-name"]',
    ) as HTMLInputElement;
    await waitFor(() => name.disabled === false);
    typeInto(name, 'skill-one');
    typeInto(
      live.container.querySelector('[data-testid="settings-skill-editor-description"]') as HTMLTextAreaElement,
      'Renamed skill',
    );
    typeInto(
      live.container.querySelector('[data-testid="settings-skill-editor-body"]') as HTMLTextAreaElement,
      '# Renamed body',
    );
    interact(() =>
      (live!.container.querySelector('[data-testid="settings-skill-editor-save"]') as HTMLElement).click(),
    );
    await waitFor(() => vi.mocked(client.updateSkill).mock.calls.length === 1);
    expect(client.updateSkill).toHaveBeenCalledWith('skill-1', {
      description: 'Renamed skill',
      body: '# Renamed body',
      newName: 'skill-one',
    });
  });

  it('saves the scan roots and refreshes the list', async () => {
    const client = stub();
    live = mount(<CapabilityAdmin client={client} />);
    await loadSkills(live.container);
    interact(() =>
      (live!.container.querySelector('[data-testid="settings-skills-roots-edit"]') as HTMLElement).click(),
    );
    typeInto(
      live.container.querySelector('[data-testid="settings-skills-roots-input"]') as HTMLTextAreaElement,
      'D:\\skills\nE:\\shared-skills',
    );
    interact(() =>
      (live!.container.querySelector('[data-testid="settings-skills-roots-save"]') as HTMLElement).click(),
    );
    await waitFor(() => vi.mocked(client.updateSkillRoots).mock.calls.length === 1);
    expect(client.updateSkillRoots).toHaveBeenCalledWith({
      roots: ['D:\\skills', 'E:\\shared-skills'],
    });
    await waitFor(() =>
      live!.container.querySelector('[data-testid="settings-skills-roots-editor"]') === null,
    );
  });

  it('edits an MCP entry with env, headers and a timeout', async () => {
    const client = stub();
    live = mount(<CapabilityAdmin client={client} />);
    await loadMcp(live.container);

    interact(() =>
      (live!.container.querySelector('[data-testid="settings-mcp-edit-alpha"]') as HTMLElement).click(),
    );
    expect(live.container.querySelector('[data-testid="settings-mcp-editor"]')).not.toBeNull();
    expect(
      (live.container.querySelector('[data-testid="settings-mcp-editor-program"]') as HTMLInputElement).value,
    ).toBe('npx');

    typeInto(
      live.container.querySelector('[data-testid="settings-mcp-editor-env"]') as HTMLTextAreaElement,
      'API_KEY=secret\nREGION=east',
    );
    typeInto(
      live.container.querySelector('[data-testid="settings-mcp-editor-timeout"]') as HTMLInputElement,
      '30000',
    );
    interact(() =>
      (live!.container.querySelector('[data-testid="settings-mcp-editor-save"]') as HTMLElement).click(),
    );

    await waitFor(() => vi.mocked(client.updateMcp).mock.calls.length === 1);
    expect(client.updateMcp).toHaveBeenCalledWith('alpha', {
      name: 'alpha',
      transport: 'stdio',
      command: ['npx', '-y', 'alpha'],
      env: ['API_KEY=secret', 'REGION=east'],
      timeoutMs: 30000,
    });
    await waitFor(() => vi.mocked(client.mcpServers).mock.calls.length === 2);
    await waitFor(() => live!.container.querySelector('[data-testid="settings-mcp-editor"]') === null);
  });

  it('renames an MCP entry through newName', async () => {
    const client = stub();
    live = mount(<CapabilityAdmin client={client} />);
    await loadMcp(live.container);
    interact(() =>
      (live!.container.querySelector('[data-testid="settings-mcp-edit-alpha"]') as HTMLElement).click(),
    );
    typeInto(
      live.container.querySelector('[data-testid="settings-mcp-editor-name"]') as HTMLInputElement,
      'alpha-next',
    );
    interact(() =>
      (live!.container.querySelector('[data-testid="settings-mcp-editor-save"]') as HTMLElement).click(),
    );
    await waitFor(() => vi.mocked(client.updateMcp).mock.calls.length === 1);
    expect(client.updateMcp).toHaveBeenCalledWith(
      'alpha',
      expect.objectContaining({ name: 'alpha-next', newName: 'alpha-next' }),
    );
  });
});
