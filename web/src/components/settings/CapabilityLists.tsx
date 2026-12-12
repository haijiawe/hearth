// 技能与专家清单：能力快照。
//
// 数据来自 GET /api/capabilities（api/control/capabilities.ts 的 parseReport），那一份报告
// 已经替我们做了防御式解码：认不出的条目直接丢掉，active 只有显式 true 才算提供。
//
// 这一层是只读的：不写 config，不装技能，也不把「未提供」误画成「没有」。
// 管理动作在 CapabilityAdmin 里，两者故意分开，避免读快照的页面偷偷改变机器状态。
import { useState } from 'react';
import type { CapabilityEntry, CapabilityReport } from '../../api/control/capabilities';
import { t as ui } from '../../i18n';

export interface CapabilityListsProps {
  report: CapabilityReport | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  /** One section can ask for one group; the overview asks for everything. */
  only?: readonly GroupDefinition['id'][];
}

type CapabilityFilter = 'all' | 'active' | 'inactive';

interface GroupDefinition {
  id: 'skills' | 'experts' | 'teams' | 'plugins' | 'mcp';
  title: string;
  testId: string;
}

// 技能排在最前：它是最常被打开、也最常需要排查的一组。其余分组按
// 「团队 → 插件 → MCP」排，空组也保留一个计数位，避免页面
// 随报告内容忽长忽短。插件包不再单列：每个包本身就是插件，已经在
// 「插件」组里出现，单列一组只会多一份重复入口。
const GROUPS: readonly GroupDefinition[] = [
  { id: 'skills', title: 'cap.skills', testId: 'settings-skills' },
  { id: 'experts', title: 'ui.87c5b89d74', testId: 'settings-experts' },
  { id: 'teams', title: 'ui.21d7042ff0', testId: 'settings-teams' },
  { id: 'plugins', title: 'cap.plugins', testId: 'settings-capability-plugins' },
  { id: 'mcp', title: 'cap.servers', testId: 'settings-capability-mcp' },
];

function matchesFilter(entry: CapabilityEntry, filter: CapabilityFilter): boolean {
  if (filter === 'active') return entry.active;
  if (filter === 'inactive') return !entry.active;
  return true;
}

function EntryList({
  entries,
  filter,
}: {
  entries: readonly CapabilityEntry[];
  filter: CapabilityFilter;
}) {
  if (entries.length === 0) {
    return (
      <span
        className="settings-badge"
        data-testid="settings-capability-empty"
        title={ui('ui.2ea57272c2')}
      >
        {ui('dyn.f1b46a8c5d')}
      </span>
    );
  }

  const visible = entries.filter((entry) => matchesFilter(entry, filter));
  if (visible.length === 0) {
    return (
      <p className="settings-capability-filter-empty" role="status">
        {ui('cap.lists.noMatch')}
      </p>
    );
  }

  return (
    <ul className="settings-list">
      {visible.map((entry) => (
        <li
          key={entry.name}
          className="settings-list-item"
          data-testid="settings-capability-entry"
          data-active={entry.active}
        >
          <div className="settings-list-item-head">
            <code className="settings-pack-code">{entry.name}</code>
            <span
              className={entry.active ? 'settings-badge settings-badge-accent' : 'settings-badge'}
              data-active={entry.active}
            >
              {entry.active ? ui('dyn.df657e950a') : ui('dyn.071fb244ea')}
            </span>
          </div>
          {entry.detail === '' ? null : (
            <p className="settings-list-detail" title={entry.detail}>
              {entry.detail}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

function groupEntries(report: CapabilityReport, id: GroupDefinition['id']): readonly CapabilityEntry[] {
  return report[id];
}

export function CapabilityLists({ report, loading, error, onRetry, only }: CapabilityListsProps) {
  const [filter, setFilter] = useState<CapabilityFilter>('all');

  if (loading && report === null) {
    return (
      <p className="settings-note" data-testid="settings-capabilities-loading">{ui('ui.f950213ab7')}</p>
    );
  }
  if (report === null) {
    return (
      <div className="settings-readonly" role="alert" data-testid="settings-capabilities-error">
        <p className="settings-note">{ui('ui.decfa89a44')}{error ?? ui("dyn.1a3f23c84b")}</p>
        <div>
          <button type="button" className="button" data-testid="settings-capabilities-retry" onClick={onRetry}>{ui('ui.e2d53a6d3a')}</button>
        </div>
      </div>
    );
  }

  const groups = only === undefined
    ? GROUPS
    : GROUPS.filter((group) => only.includes(group.id));

  let total = 0;
  let active = 0;
  for (const group of groups) {
    for (const entry of groupEntries(report, group.id)) {
      total += 1;
      if (entry.active) active += 1;
    }
  }
  const inactive = total - active;
  // A dedicated section's read-only snapshot has nothing to add when the group
  // is empty; the writable panel below owns the empty state. Rendering it here
  // would put a "not recorded" badge directly above "0 entries, already read".
  if (only !== undefined && total === 0) return null;
  const filters: readonly { id: CapabilityFilter; label: string; count: number }[] = [
    { id: 'all', label: ui('cap.lists.all'), count: total },
    { id: 'active', label: ui('cap.lists.active'), count: active },
    { id: 'inactive', label: ui('cap.lists.inactive'), count: inactive },
  ];
  // A dedicated section must keep its group visible at zero rows; the
  // overview keeps the old "skills/experts/teams always have a slot" rule.
  const visibleGroups = only === undefined
    ? groups.filter((group) =>
        groupEntries(report, group.id).length > 0
          || group.id === 'skills'
          || group.id === 'experts'
          || group.id === 'teams',
      )
    : groups;

  return (
    <div className="settings-capabilities-panel" data-testid="settings-capabilities">
      {only === undefined || total > 0 ? (
        <header className={`settings-capabilities-summary${only === undefined ? '' : ' is-dedicated'}`}>
          {only === undefined ? (
            <div className="settings-capabilities-summary-copy">
              <span className="settings-capabilities-kicker">{ui('cap.lists.kicker')}</span>
              <strong>{ui('cap.lists.summary', { v1: total, v2: active, v3: inactive })}</strong>
              <p>{ui('cap.lists.hint')}</p>
            </div>
          ) : null}
          <div
            className="settings-capability-filter"
            role="group"
            aria-label={ui('cap.lists.filterLabel')}
          >
            {filters.map((item) => (
              <button
                key={item.id}
                type="button"
                className="settings-capability-filter-button"
                aria-pressed={filter === item.id}
                data-testid={`settings-capabilities-filter-${item.id}`}
                onClick={() => {
                  setFilter(item.id);
                }}
              >
                {item.label}
                <span>{item.count}</span>
              </button>
            ))}
          </div>
        </header>
      ) : null}

      <div className="settings-capability-groups">
        {visibleGroups.map((group) => {
          const entries = groupEntries(report, group.id);
          const groupActive = entries.filter((entry) => entry.active).length;
          return (
            <section
              key={group.id}
              className={`settings-list-group settings-capability-group${entries.length === 0 ? ' is-empty' : ''}`}
              data-testid={group.testId}
            >
              {only === undefined ? (
                <header className="settings-list-head">
                  <h3>{ui(group.title)}</h3>
                  <span
                    className="settings-list-count"
                    title={ui('cap.lists.summary', {
                      v1: entries.length,
                      v2: groupActive,
                      v3: entries.length - groupActive,
                    })}
                  >
                    {groupActive}/{entries.length}
                  </span>
                </header>
              ) : null}
              <EntryList entries={entries} filter={filter} />
            </section>
          );
        })}
      </div>
      {error === null ? null : (
        <p className="settings-note" role="status">{ui('ui.9f2acf383a')}{error}
        </p>
      )}
    </div>
  );
}
