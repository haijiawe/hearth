// The capabilities section's write controls: skills on disk and MCP entries in
// `config.json`.
//
// Nothing here is a guess about the machine. The lists come from the server,
// which asks the CLI; a failure is printed instead of an empty list, and a
// disabled skill still shows its directory so the operator can find the file.
//
// Two operational rules matter more than the visuals:
// - a mutation is not finished when the POST returns; the list refresh that
//   follows is part of the operation, so `busy` stays set until it lands;
// - deleting an MCP entry is not reversible from the UI, so it needs a second,
//   explicit click before anything is written.
import { useEffect, useMemo, useRef, useState } from 'react';
import { t as ui } from '../../i18n';
import type {
  McpEntry,
  McpInstallRequest,
  McpReport,
  McpUpdateRequest,
  MutationReply,
  SkillDetail,
  SkillEntry,
  SkillInstallRequest,
  SkillRootsUpdateRequest,
  SkillUpdateRequest,
  SkillsReport,
} from '../../api/control/capabilityAdmin';
import { McpEditor } from './McpEditor';

export interface CapabilityAdminClient {
  skills(): Promise<SkillsReport>;
  skill(name: string): Promise<SkillDetail>;
  setSkillEnabled(name: string, enabled: boolean): Promise<MutationReply>;
  updateSkill(name: string, request: SkillUpdateRequest): Promise<MutationReply>;
  updateSkillRoots(request: SkillRootsUpdateRequest): Promise<SkillsReport>;
  installSkill(request: SkillInstallRequest): Promise<MutationReply>;
  mcpServers(): Promise<McpReport>;
  setMcpEnabled(name: string, enabled: boolean): Promise<MutationReply>;
  updateMcp(name: string, request: McpUpdateRequest): Promise<MutationReply>;
  installMcp(request: McpInstallRequest): Promise<MutationReply>;
  removeMcp(name: string): Promise<MutationReply>;
}

type SkillDraft = {
  originalName: string;
  name: string;
  description: string;
  body: string;
  path: string;
  root: string;
  enabled: boolean;
  loading: boolean;
  loaded: boolean;
};

/** Lists can be long; render a window and say how much is behind it. */
const PAGE_SIZE = 12;

function messageOf(value: unknown): string {
  return value instanceof Error ? value.message : String(value);
}

function matches(query: string, values: string[]): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === '') return true;
  return values.some((value) => value.toLowerCase().includes(needle));
}

export function CapabilityAdmin({
  client,
  onChanged,
  only,
}: {
  client: CapabilityAdminClient;
  onChanged?: () => void;
  /** A dedicated section renders one block; the overview renders both. */
  only?: 'skills' | 'mcp';
}) {
  const [skills, setSkills] = useState<SkillsReport | null>(null);
  const [mcp, setMcp] = useState<McpReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [skillDir, setSkillDir] = useState('');
  const [skillEditor, setSkillEditor] = useState<SkillDraft | null>(null);
  const [skillError, setSkillError] = useState<string | null>(null);
  const [rootsDraft, setRootsDraft] = useState<string | null>(null);
  const [rootsError, setRootsError] = useState<string | null>(null);
  const [mcpEditor, setMcpEditor] = useState<{ mode: 'add' | 'edit'; entry: McpEntry | null } | null>(null);
  const [skillQuery, setSkillQuery] = useState('');
  const [mcpQuery, setMcpQuery] = useState('');
  const [skillLimit, setSkillLimit] = useState(PAGE_SIZE);
  const [mcpLimit, setMcpLimit] = useState(PAGE_SIZE);
  const [removingMcp, setRemovingMcp] = useState<string | null>(null);
  // A ref closes the gap between the first click and React committing `busy`:
  // two synchronous clicks must not both start a write.
  const busyRef = useRef<string | null>(null);

  const start = (key: string): boolean => {
    if (busyRef.current !== null) return false;
    busyRef.current = key;
    setBusy(key);
    setError(null);
    setNotice(null);
    return true;
  };

  const finish = (): void => {
    busyRef.current = null;
    setBusy(null);
  };

  const readSkills = async (): Promise<void> => {
    setSkills(await client.skills());
  };

  const readMcp = async (): Promise<void> => {
    setMcp(await client.mcpServers());
  };

  const loadSkills = async (): Promise<void> => {
    if (!start('skills')) return;
    try {
      await readSkills();
    } catch (cause: unknown) {
      setError(messageOf(cause));
    } finally {
      finish();
    }
  };

  const loadMcp = async (): Promise<void> => {
    if (!start('mcp')) return;
    setRemovingMcp(null);
    try {
      await readMcp();
    } catch (cause: unknown) {
      setError(messageOf(cause));
    } finally {
      finish();
    }
  };

  // A section shell mounts only the active tab. Loading on mount means opening
  // 技能/MCP shows the real list immediately instead of an empty state that
  // looks like the panel has nothing to configure.
  useEffect(() => {
    if (only === 'skills') void loadSkills();
    else if (only === 'mcp') void loadMcp();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [only]);

  const openSkill = (skill: SkillEntry): void => {
    setSkillError(null);
    setSkillEditor({
      originalName: skill.name,
      name: skill.name,
      description: skill.description,
      body: '',
      path: skill.path,
      root: skill.root,
      enabled: skill.enabled,
      loading: true,
      loaded: false,
    });
    void client
      .skill(skill.name)
      .then((detail) => {
        setSkillEditor((current) =>
          current === null || current.originalName !== skill.name
            ? current
            : {
                ...current,
                originalName: detail.name,
                name: detail.name,
                description: detail.description,
                body: detail.body,
                path: detail.path,
                root: detail.root,
                enabled: detail.enabled,
                loading: false,
                loaded: true,
              },
        );
      })
      .catch((cause: unknown) => {
        setSkillError(messageOf(cause));
        setSkillEditor((current) =>
          current === null || current.originalName !== skill.name
            ? current
            : { ...current, loading: false },
        );
      });
  };

  const saveRoots = async (): Promise<void> => {
    if (rootsDraft === null) return;
    const lines = rootsDraft
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '');
    const bad = lines.find(
      (line) =>
        !(
          line === '~' ||
          line.startsWith('~/') ||
          line.startsWith('~\\') ||
          line.startsWith('/') ||
          line.startsWith('\\\\') ||
          /^[A-Za-z]:[\\/]/.test(line)
        ),
    );
    if (bad !== undefined) {
      setRootsError(ui('cap.skills.roots.absolute', { v1: bad }));
      return;
    }
    const seen = new Set<string>();
    const duplicate = lines.find((line) => {
      const key = line.replace(/\\/g, '/').toLowerCase();
      if (seen.has(key)) return true;
      seen.add(key);
      return false;
    });
    if (duplicate !== undefined) {
      setRootsError(ui('cap.skills.roots.duplicate', { v1: duplicate }));
      return;
    }
    if (!start('skill-roots')) return;
    setRootsError(null);
    try {
      const report = await client.updateSkillRoots({ roots: lines });
      setSkills(report);
      setRootsDraft(null);
      setNotice(ui('cap.skills.roots.saved'));
      onChanged?.();
    } catch (cause: unknown) {
      setRootsError(messageOf(cause));
    } finally {
      finish();
    }
  };

  const perform = async (
    key: string,
    action: () => Promise<MutationReply>,
    after: () => Promise<void> | void,
    fallback?: string,
  ): Promise<void> => {
    if (!start(key)) return;
    try {
      const reply = await action();
      setNotice(
        reply.message ||
          fallback ||
          `${reply.name}: ${reply.enabled ? ui('已启用') : ui('已停用')}`,
      );
      // Refresh before releasing the buttons. The list is the confirmation the
      // operator reads; a stale row under an enabled button would be a lie.
      await after();
      onChanged?.();
    } catch (cause: unknown) {
      setError(messageOf(cause));
    } finally {
      finish();
    }
  };

  const skillRows = useMemo(
    () =>
      (skills?.skills ?? []).filter((skill) =>
        matches(skillQuery, [skill.name, skill.description, skill.path]),
      ),
    [skills, skillQuery],
  );
  const shownSkills = skillRows.slice(0, skillLimit);
  const skillRest = skillRows.length - shownSkills.length;

  const mcpRows = useMemo(
    () =>
      (mcp?.servers ?? []).filter((server) =>
        matches(mcpQuery, [
          server.name,
          server.transport,
          server.command.join(' '),
          server.url,
          server.problem,
        ]),
      ),
    [mcp, mcpQuery],
  );
  const shownMcp = mcpRows.slice(0, mcpLimit);
  const mcpRest = mcpRows.length - shownMcp.length;

  const skillCount = skills?.skills.length ?? 0;
  const enabledSkills = skills?.skills.filter((skill) => skill.enabled).length ?? 0;
  const skillRoots =
    skills === null || skills.roots.length === 0
      ? ui('cap.skills.roots.none')
      : skills.roots.join(' · ');
  const mcpCount = mcp?.servers.length ?? 0;
  const enabledMcp = mcp?.servers.filter((server) => server.enabled).length ?? 0;

  return (
    <section
      className="settings-capability-admin"
      aria-label={
        only === 'skills'
          ? ui('cap.skills.title')
          : only === 'mcp'
            ? ui('cap.servers')
            : ui('cap.admin.title')
      }
      aria-busy={busy !== null}
    >
      {only === undefined ? (
        <header className="settings-admin-head">
          <div>
            <h3>{ui('cap.admin.title')}</h3>
            <p>{ui('cap.admin.lead')}</p>
          </div>
        </header>
      ) : null}

      {error === null ? null : (
        <p className="banner banner-error" role="alert">{error}</p>
      )}
      {notice === null ? null : <p className="settings-note" role="status">{notice}</p>}

      {only === 'mcp' ? null : (
      <details className="settings-capability-block">
        <summary>
          <span className="settings-admin-block-mark" aria-hidden="true">SK</span>
          <span className="settings-admin-block-heading">
            <span className="settings-admin-block-title">{ui('cap.skills.title')}</span>
            <span className="settings-admin-block-caption">{ui('cap.skills.caption')}</span>
          </span>
          <span className={skills === null ? 'settings-admin-block-state' : 'settings-admin-block-state is-loaded'}>
            {skills === null
              ? ui('cap.admin.notLoaded')
              : ui('cap.admin.counts', { v1: skillCount, v2: enabledSkills })}
          </span>
        </summary>

        <div className="settings-admin-panel">
          <p className="settings-admin-hint">{ui('cap.skills.panelHint')}</p>

          {skills === null ? (
            <div className="settings-admin-empty-state">
              <span className="settings-admin-empty-mark" aria-hidden="true">SK</span>
              <div className="settings-admin-empty-copy">
                <strong>{ui('cap.skills.emptyState')}</strong>
                <p>{ui('cap.skills.emptyStateHint')}</p>
              </div>
              <button
                type="button"
                className="button settings-admin-primary"
                onClick={() => void loadSkills()}
                disabled={busy !== null}
              >
                {busy === 'skills' ? ui('cap.loading') : ui('cap.skills.load')}
              </button>
            </div>
          ) : (
            <>
              <div className="settings-admin-toolbar">
                <div className="settings-admin-stats" data-testid="settings-skills-summary">
                  <span className="settings-admin-stat">
                    <strong>{skillCount}</strong>
                    <small>{ui('cap.skills.count')}</small>
                  </span>
                  <span className="settings-admin-stat">
                    <strong>{enabledSkills}</strong>
                    <small>{ui('已启用')}</small>
                  </span>
                </div>
                <div className="settings-admin-root">
                  <span>{ui('cap.skills.root')}</span>
                  <code title={skillRoots}>{skillRoots}</code>
                </div>
                <button
                  type="button"
                  className="button settings-admin-refresh"
                  onClick={() => void loadSkills()}
                  disabled={busy !== null}
                >
                  {busy === 'skills' ? ui('cap.loading') : ui('cap.skills.refresh')}
                </button>
                <button
                  type="button"
                  className="button settings-admin-refresh"
                  data-testid="settings-skills-roots-edit"
                  onClick={() => {
                    setRootsDraft(skills.roots.join('\n'));
                    setRootsError(null);
                  }}
                  disabled={busy !== null || rootsDraft !== null}
                >
                  {ui('cap.skills.roots.edit')}
                </button>
              </div>

              {rootsDraft === null ? null : (
                <form
                  className="settings-admin-editor"
                  data-testid="settings-skills-roots-editor"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void saveRoots();
                  }}
                >
                  <header className="settings-admin-editor-head">
                    <div>
                      <strong>{ui('cap.skills.roots.title')}</strong>
                      <p>{ui('cap.skills.roots.hint')}</p>
                    </div>
                    <div className="settings-admin-install-actions">
                      <button
                        type="button"
                        className="button settings-admin-refresh"
                        disabled={busy !== null}
                        onClick={() => {
                          setRootsDraft(null);
                          setRootsError(null);
                        }}
                      >
                        {ui('取消')}
                      </button>
                      <button
                        type="submit"
                        className="button settings-admin-submit"
                        data-testid="settings-skills-roots-save"
                        disabled={busy !== null}
                      >
                        {busy === 'skill-roots' ? ui('写入中…') : ui('保存')}
                      </button>
                    </div>
                  </header>
                  {rootsError === null ? null : (
                    <p className="banner banner-error" role="alert">{rootsError}</p>
                  )}
                  <label className="settings-admin-field is-wide">
                    <span>{ui('cap.skills.roots.field')}</span>
                    <textarea
                      className="input settings-admin-textarea is-body"
                      value={rootsDraft}
                      data-testid="settings-skills-roots-input"
                      placeholder={ui('cap.skills.roots.placeholder')}
                      onChange={(event) => {
                        setRootsDraft(event.target.value);
                        setRootsError(null);
                      }}
                    />
                  </label>
                  <p className="settings-admin-hint">{ui('cap.skills.roots.default')}</p>
                </form>
              )}

              {skills.skills.length === 0 ? (
                <p className="settings-admin-empty">{ui('cap.skills.empty')}</p>
              ) : (
                <>
                  <div className="settings-admin-listbar">
                    <label className="settings-admin-search">
                      <span aria-hidden="true">⌕</span>
                      <input
                        type="search"
                        value={skillQuery}
                        placeholder={ui('cap.admin.searchSkills')}
                        aria-label={ui('cap.admin.searchSkills')}
                        data-testid="settings-skills-search"
                        onChange={(event) => {
                          setSkillQuery(event.target.value);
                          setSkillLimit(PAGE_SIZE);
                        }}
                      />
                    </label>
                    <span className="settings-admin-limit" data-testid="settings-skills-limit">
                      {ui('cap.admin.showing', {
                        v1: shownSkills.length,
                        v2: skillRows.length,
                      })}
                    </span>
                  </div>

                  {skillRows.length === 0 ? (
                    <div className="settings-admin-empty" data-testid="settings-skills-nomatch">
                      <span>{ui('cap.admin.noMatch')}</span>
                      <button
                        type="button"
                        className="button settings-admin-refresh"
                        onClick={() => {
                          setSkillQuery('');
                          setSkillLimit(PAGE_SIZE);
                        }}
                      >
                        {ui('cap.admin.clearSearch')}
                      </button>
                    </div>
                  ) : (
                    <ul className="settings-admin-list">
                      {shownSkills.map((skill) => (
                        <li
                          key={`${skill.root}/${skill.name}`}
                          className={
                            skill.enabled
                              ? 'settings-admin-card is-enabled'
                              : 'settings-admin-card is-disabled'
                          }
                        >
                          <span className="settings-admin-state-dot" aria-hidden="true" />
                          <div className="settings-admin-card-body">
                            <div className="settings-admin-card-head">
                              <strong className="settings-admin-name">{skill.name}</strong>
                              <span className={skill.enabled ? 'settings-badge settings-badge-accent' : 'settings-badge'}>
                                {skill.enabled ? ui('已启用') : ui('已停用')}
                              </span>
                            </div>
                            <p className="settings-admin-card-desc">
                              {skill.description || ui('cap.admin.noDescription')}
                            </p>
                            <code className="settings-admin-card-path" title={skill.path}>{skill.path}</code>
                          </div>
                          <div className="settings-admin-actions">
                            <button
                              type="button"
                              className="button settings-admin-card-action"
                              data-testid={`settings-skill-edit-${skill.name}`}
                              disabled={busy !== null}
                              onClick={() => openSkill(skill)}
                            >
                              {ui('编辑')}
                            </button>
                            <button
                              type="button"
                              className={
                                skill.enabled
                                  ? 'button settings-admin-card-action'
                                  : 'button settings-admin-card-action is-enable'
                              }
                              data-testid={`settings-skill-toggle-${skill.name}`}
                              disabled={busy !== null}
                              onClick={() =>
                                void perform(
                                  `skill:${skill.name}`,
                                  () => client.setSkillEnabled(skill.name, !skill.enabled),
                                  readSkills,
                                )
                              }
                            >
                              {busy === `skill:${skill.name}`
                                ? ui('cap.admin.working')
                                : skill.enabled
                                  ? ui('停用')
                                  : ui('启用')}
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}

                  {skillRest > 0 ? (
                    <button
                      type="button"
                      className="button settings-admin-more"
                      data-testid="settings-skills-more"
                      onClick={() => setSkillLimit((limit) => limit + PAGE_SIZE)}
                    >
                      {ui('cap.admin.more', { v1: skillRest })}
                    </button>
                  ) : null}
                </>
              )}

              <form
                className="settings-admin-install"
                onSubmit={(event) => {
                  event.preventDefault();
                  const from = skillDir.trim();
                  if (from === '' || busy !== null) return;
                  void perform(
                    'skill-install',
                    () => client.installSkill({ from }),
                    async () => {
                      setSkillDir('');
                      await readSkills();
                    },
                  );
                }}
              >
                <div className="settings-admin-install-head">
                  <strong>{ui('cap.skills.install')}</strong>
                  <p>{ui('cap.skills.installHint')}</p>
                </div>
                <div className="settings-admin-install-row">
                  <label className="settings-admin-field">
                    <span>{ui('cap.skills.dir')}</span>
                    <input
                      className="input"
                      value={skillDir}
                      placeholder={ui('cap.skills.dir.placeholder')}
                      onChange={(event) => setSkillDir(event.target.value)}
                    />
                  </label>
                  <button
                    type="submit"
                    className="button settings-admin-submit"
                    disabled={busy !== null || skillDir.trim() === ''}
                  >
                    {busy === 'skill-install' ? ui('cap.skills.installing') : ui('安装')}
                  </button>
                </div>
              </form>

              {skillEditor === null ? null : (
                <form
                  className="settings-admin-editor"
                  data-testid="settings-skill-editor"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!skillEditor.loaded) {
                      setSkillError(ui('cap.skills.editor.loadFirst'));
                      return;
                    }
                    const description = skillEditor.description.replace(/\s+/g, ' ').trim();
                    if (description === '') {
                      setSkillError(ui('cap.skills.editor.needDescription'));
                      return;
                    }
                    const nextName = skillEditor.name.trim();
                    if (nextName === '') {
                      setSkillError(ui('cap.skills.editor.needName'));
                      return;
                    }
                    if (
                      nextName !== skillEditor.originalName &&
                      !/^[a-z0-9][a-z0-9-]{0,63}$/.test(nextName)
                    ) {
                      setSkillError(ui('cap.skills.editor.badName'));
                      return;
                    }
                    const request: SkillUpdateRequest = {
                      description,
                      body: skillEditor.body,
                    };
                    if (nextName !== skillEditor.originalName) request.newName = nextName;
                    void perform(
                      `skill-update:${skillEditor.originalName}`,
                      () => client.updateSkill(skillEditor.originalName, request),
                      async () => {
                        setSkillEditor(null);
                        await readSkills();
                      },
                      ui('cap.skills.editor.saved', { v1: nextName }),
                    );
                  }}
                >
                  <header className="settings-admin-editor-head">
                    <div>
                      <span className="settings-admin-block-mark" aria-hidden="true">SK</span>
                      <strong>
                        {ui('cap.skills.editor.title', { v1: skillEditor.originalName })}
                      </strong>
                      <p>{skillEditor.path}</p>
                    </div>
                    <button
                      type="button"
                      className="button settings-admin-refresh"
                      disabled={busy !== null}
                      onClick={() => {
                        setSkillEditor(null);
                        setSkillError(null);
                      }}
                    >
                      {ui('取消')}
                    </button>
                  </header>
                  {skillEditor.loading ? (
                    <p className="settings-admin-hint" role="status">
                      {ui('cap.skills.editor.loading')}
                    </p>
                  ) : null}
                  {skillError === null ? null : (
                    <p className="banner banner-error" role="alert">{skillError}</p>
                  )}
                  <div className="settings-admin-editor-grid">
                    <label className="settings-admin-field">
                      <span>{ui('cap.skills.editor.name')}</span>
                      <input
                        className="input"
                        value={skillEditor.name}
                        data-testid="settings-skill-editor-name"
                        disabled={!skillEditor.loaded || busy !== null}
                        onChange={(event) => {
                          setSkillError(null);
                          setSkillEditor((current) =>
                            current === null ? current : { ...current, name: event.target.value },
                          );
                        }}
                      />
                    </label>
                    <label className="settings-admin-field">
                      <span>{ui('cap.skills.editor.status')}</span>
                      <input
                        className="input"
                        value={skillEditor.enabled ? ui('已启用') : ui('已停用')}
                        readOnly
                      />
                    </label>
                    <label className="settings-admin-field is-wide">
                      <span>{ui('cap.skills.editor.description')}</span>
                      <textarea
                        className="input settings-admin-textarea"
                        value={skillEditor.description}
                        data-testid="settings-skill-editor-description"
                        disabled={!skillEditor.loaded || busy !== null}
                        onChange={(event) => {
                          setSkillError(null);
                          setSkillEditor((current) =>
                            current === null ? current : { ...current, description: event.target.value },
                          );
                        }}
                      />
                    </label>
                    <label className="settings-admin-field is-wide">
                      <span>{ui('cap.skills.editor.body')}</span>
                      <textarea
                        className="input settings-admin-textarea is-body"
                        value={skillEditor.body}
                        data-testid="settings-skill-editor-body"
                        disabled={!skillEditor.loaded || busy !== null}
                        onChange={(event) => {
                          setSkillError(null);
                          setSkillEditor((current) =>
                            current === null ? current : { ...current, body: event.target.value },
                          );
                        }}
                      />
                    </label>
                  </div>
                  <p className="settings-admin-hint">{ui('cap.skills.editor.hint')}</p>
                  <p className="settings-admin-hint">{ui('cap.skills.editor.renameHint')}</p>
                  <div className="settings-admin-install-actions">
                    <button
                      type="submit"
                      className="button settings-admin-submit"
                      data-testid="settings-skill-editor-save"
                      disabled={
                        busy !== null ||
                        !skillEditor.loaded ||
                        skillEditor.loading ||
                        skillEditor.description.trim() === ''
                      }
                    >
                      {busy === `skill-update:${skillEditor.originalName}`
                        ? ui('写入中…')
                        : ui('保存')}
                    </button>
                  </div>
                </form>
              )}
            </>
          )}
        </div>
      </details>
      )}

      {only === 'skills' ? null : (
      <details className="settings-capability-block">
        <summary>
          <span className="settings-admin-block-mark" aria-hidden="true">MCP</span>
          <span className="settings-admin-block-heading">
            <span className="settings-admin-block-title">{ui('cap.mcp.title')}</span>
            <span className="settings-admin-block-caption">{ui('cap.mcp.caption')}</span>
          </span>
          <span className={mcp === null ? 'settings-admin-block-state' : 'settings-admin-block-state is-loaded'}>
            {mcp === null
              ? ui('cap.admin.notLoaded')
              : ui('cap.admin.counts', { v1: mcpCount, v2: enabledMcp })}
          </span>
        </summary>

        <div className="settings-admin-panel">
          <p className="settings-admin-hint">{ui('cap.mcp.panelHint')}</p>

          {mcp === null ? (
            <div className="settings-admin-empty-state">
              <span className="settings-admin-empty-mark" aria-hidden="true">MCP</span>
              <div className="settings-admin-empty-copy">
                <strong>{ui('cap.mcp.emptyState')}</strong>
                <p>{ui('cap.mcp.emptyStateHint')}</p>
              </div>
              <button
                type="button"
                className="button settings-admin-primary"
                onClick={() => void loadMcp()}
                disabled={busy !== null}
              >
                {busy === 'mcp' ? ui('cap.loading') : ui('cap.mcp.load')}
              </button>
            </div>
          ) : (
            <>
              <div className="settings-admin-toolbar">
                <div className="settings-admin-stats" data-testid="settings-mcp-summary">
                  <span className="settings-admin-stat">
                    <strong>{mcpCount}</strong>
                    <small>{ui('cap.mcp.serverCount')}</small>
                  </span>
                  <span className="settings-admin-stat">
                    <strong>{enabledMcp}</strong>
                    <small>{ui('已启用')}</small>
                  </span>
                </div>
                <div className="settings-admin-root">
                  <span>{ui('cap.mcp.file')}</span>
                  <code>config.json</code>
                </div>
                <button
                  type="button"
                  className="button settings-admin-refresh"
                  onClick={() => void loadMcp()}
                  disabled={busy !== null}
                >
                  {busy === 'mcp' ? ui('cap.loading') : ui('cap.mcp.refresh')}
                </button>
              </div>

              {mcp.servers.length === 0 ? (
                <p className="settings-admin-empty">{ui('cap.mcp.empty')}</p>
              ) : (
                <>
                  <div className="settings-admin-listbar">
                    <label className="settings-admin-search">
                      <span aria-hidden="true">⌕</span>
                      <input
                        type="search"
                        value={mcpQuery}
                        placeholder={ui('cap.admin.searchMcp')}
                        aria-label={ui('cap.admin.searchMcp')}
                        data-testid="settings-mcp-search"
                        onChange={(event) => {
                          setMcpQuery(event.target.value);
                          setMcpLimit(PAGE_SIZE);
                        }}
                      />
                    </label>
                    <span className="settings-admin-limit" data-testid="settings-mcp-limit">
                      {ui('cap.admin.showing', { v1: shownMcp.length, v2: mcpRows.length })}
                    </span>
                  </div>

                  {mcpRows.length === 0 ? (
                    <div className="settings-admin-empty" data-testid="settings-mcp-nomatch">
                      <span>{ui('cap.admin.noMatch')}</span>
                      <button
                        type="button"
                        className="button settings-admin-refresh"
                        onClick={() => {
                          setMcpQuery('');
                          setMcpLimit(PAGE_SIZE);
                        }}
                      >
                        {ui('cap.admin.clearSearch')}
                      </button>
                    </div>
                  ) : (
                    <ul className="settings-admin-list">
                      {shownMcp.map((server) => (
                        <li
                          key={server.name}
                          className={[
                            'settings-admin-card',
                            'settings-admin-card-mcp',
                            server.enabled ? 'is-enabled' : 'is-disabled',
                            removingMcp === server.name ? 'is-confirming' : '',
                          ]
                            .filter(Boolean)
                            .join(' ')}
                        >
                          <span className="settings-admin-state-dot" aria-hidden="true" />
                          <div className="settings-admin-card-body">
                            <div className="settings-admin-card-head">
                              <strong className="settings-admin-name">{server.name}</strong>
                              <span className={server.enabled ? 'settings-badge settings-badge-accent' : 'settings-badge'}>
                                {server.enabled ? ui('cap.mcp.enabled') : ui('cap.mcp.disabled')}
                              </span>
                              <span className="settings-admin-transport">{server.transport}</span>
                            </div>
                            <code className="settings-admin-command" title={server.url || server.command.join(' ')}>
                              {server.url || server.command.join(' ')}
                            </code>
                            <span className={server.complete ? 'settings-admin-readiness' : 'settings-admin-readiness is-error'}>
                              {server.problem || (server.complete ? ui('cap.mcp.ready') : ui('cap.mcp.incomplete'))}
                            </span>
                          </div>
                          <div className="settings-admin-actions">
                            <button
                              type="button"
                              className="button settings-admin-card-action"
                              data-testid={`settings-mcp-edit-${server.name}`}
                              disabled={busy !== null}
                              onClick={() => setMcpEditor({ mode: 'edit', entry: server })}
                            >
                              {ui('编辑')}
                            </button>
                            <button
                              type="button"
                              className={
                                server.enabled
                                  ? 'button settings-admin-card-action'
                                  : 'button settings-admin-card-action is-enable'
                              }
                              disabled={busy !== null}
                              onClick={() =>
                                void perform(
                                  `mcp:${server.name}`,
                                  () => client.setMcpEnabled(server.name, !server.enabled),
                                  readMcp,
                                )
                              }
                            >
                              {server.enabled ? ui('停用') : ui('启用')}
                            </button>
                            {removingMcp === server.name ? (
                              <div
                                className="settings-admin-confirm"
                                role="group"
                                aria-label={ui('cap.admin.removeConfirm', { v1: server.name })}
                                data-testid={`settings-mcp-confirm-${server.name}`}
                              >
                                <span>{ui('cap.admin.removeConfirm', { v1: server.name })}</span>
                                <button
                                  type="button"
                                  className="button settings-admin-card-action settings-admin-action-danger"
                                  data-testid={`settings-mcp-remove-${server.name}`}
                                  disabled={busy !== null}
                                  onClick={() => {
                                    setRemovingMcp(null);
                                    void perform(
                                      `mcp-remove:${server.name}`,
                                      () => client.removeMcp(server.name),
                                      readMcp,
                                      ui('cap.admin.removed', { v1: server.name }),
                                    );
                                  }}
                                >
                                  {ui('cap.admin.confirmRemove')}
                                </button>
                                <button
                                  type="button"
                                  className="button settings-admin-card-action"
                                  disabled={busy !== null}
                                  onClick={() => setRemovingMcp(null)}
                                >
                                  {ui('取消')}
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                className="button settings-admin-card-action settings-admin-action-danger"
                                data-testid={`settings-mcp-delete-${server.name}`}
                                disabled={busy !== null}
                                onClick={() => setRemovingMcp(server.name)}
                              >
                                {ui('删除')}
                              </button>
                            )}
                          </div>
                          {mcpEditor?.mode === 'edit' && mcpEditor.entry?.name === server.name ? (
                            <McpEditor
                              key={`mcp-edit-${server.name}`}
                              mode="edit"
                              entry={server}
                              busy={busy === `mcp-update:${server.name}`}
                              onCancel={() => setMcpEditor(null)}
                              onSubmit={(request) => {
                                void perform(
                                  `mcp-update:${server.name}`,
                                  () => client.updateMcp(server.name, request),
                                  async () => {
                                    setMcpEditor(null);
                                    await readMcp();
                                  },
                                  ui('cap.mcp.saved', { v1: server.name }),
                                );
                              }}
                            />
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}

                  {mcpRest > 0 ? (
                    <button
                      type="button"
                      className="button settings-admin-more"
                      data-testid="settings-mcp-more"
                      onClick={() => setMcpLimit((limit) => limit + PAGE_SIZE)}
                    >
                      {ui('cap.admin.more', { v1: mcpRest })}
                    </button>
                  ) : null}
                </>
              )}

              {mcpEditor === null || mcpEditor.mode !== 'add' ? (
                <div className="settings-admin-install-actions">
                  <button
                    type="button"
                    className="button settings-admin-submit"
                    data-testid="settings-mcp-add"
                    disabled={busy !== null}
                    onClick={() => setMcpEditor({ mode: 'add', entry: null })}
                  >
                    {ui('cap.mcp.add')}
                  </button>
                </div>
              ) : (
                <McpEditor
                  key="mcp-add"
                  mode="add"
                  entry={null}
                  busy={busy === 'mcp-install'}
                  onCancel={() => setMcpEditor(null)}
                  onSubmit={(request) => {
                    void perform(
                      'mcp-install',
                      () => client.installMcp(request),
                      async () => {
                        setMcpEditor(null);
                        await readMcp();
                      },
                      ui('cap.mcp.added', { v1: request.name }),
                    );
                  }}
                />
              )}
            </>
          )}
        </div>
      </details>
      )}
    </section>
  );
}
