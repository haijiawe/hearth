// The composer's model seat, ported from DSH's ModelSelect:
//
//   trigger:  model name + reasoning level + chevron, 28px, no border
//   root:     模型 / 推理等级, each a 34px cell that drills in
//   model:    grouped list of live upstream ids, check on the current one
//   effort:   provider default + the levels the model declares
//
// The catalogue is still the live `/models` answer, not a saved allowlist. The
// selection writes config.json and moves the runner's shared model; the next
// turn rebuilds its resident host against the new id, no restart.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import type { ProviderCatalog, ProviderCatalogModel } from '../../api/providers/models';
import type { ModelSwitchReply, ProviderEffortReply } from '../../api/providers/providers';
import { t as ui } from '../../i18n';

export interface MorrowModelPickerProps {
  model: string;
  /** Reasoning level in force; empty means the provider's default. */
  effort?: string;
  /** Whether the running line's wire carries the field at all. */
  effortSupported?: boolean;
  /** Change the level for the next turn. */
  onSelectEffort?: (level: string) => Promise<ProviderEffortReply>;
  disabled?: boolean;
  /** Live upstream catalogue for the current line. */
  onLoad: () => Promise<ProviderCatalog>;
  /** Persist the id and move the runner; resolves with the id in force. */
  onSelect: (model: string) => Promise<ModelSwitchReply>;
  /** Increment from a command menu to open the same seat without a DOM query. */
  openSignal?: number;
}

type Pane = 'root' | 'model' | 'effort';

function ChevronDown(): JSX.Element {
  return (
    <svg viewBox="0 0 14 14" width="14" height="14" aria-hidden focusable="false">
      <path d="m3.5 5.25 3.5 3.5 3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ChevronRight(): JSX.Element {
  return (
    <svg viewBox="0 0 14 14" width="14" height="14" aria-hidden focusable="false">
      <path d="m5.25 3.5 3.5 3.5-3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function CheckIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden focusable="false">
      <path d="m3 8.5 3.2 3.2L13 4.9" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** DSH's data glyph: the model seat opens a catalogue, not a settings page. */
function DataIcon(): JSX.Element {
  return (
    <svg className="mo-model-trigger-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden focusable="false">
      <ellipse cx="8" cy="3.7" rx="5.1" ry="2.1" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <path d="M2.9 3.7v8.6c0 1.2 2.3 2.1 5.1 2.1s5.1-.9 5.1-2.1V3.7M2.9 8c0 1.2 2.3 2.1 5.1 2.1s5.1-.9 5.1-2.1" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

function SpinnerIcon(): JSX.Element {
  return (
    <svg className="mo-model-spinner" viewBox="0 0 16 16" width="14" height="14" aria-hidden focusable="false">
      <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeOpacity="0.35" strokeWidth="2" />
      <path d="M8 2a6 6 0 0 1 6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function effortText(level: string): string {
  if (level === '') return ui('morrow.composer.effortDefault');
  const key = `settings.provider.defaults.effort.${level}`;
  const text = ui(key);
  return text === key ? level : text;
}

export function MorrowModelPicker({
  model,
  effort = '',
  effortSupported = false,
  onSelectEffort,
  disabled = false,
  onLoad,
  onSelect,
  openSignal,
}: MorrowModelPickerProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const [pane, setPane] = useState<Pane>('root');
  const [catalog, setCatalog] = useState<ProviderCatalog | null>(null);
  const [filter, setFilter] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const root = useRef<HTMLDivElement | null>(null);
  const autoLoaded = useRef(false);
  const lastOpenSignal = useRef(0);

  const load = useCallback((): void => {
    setLoading(true);
    setError(null);
    onLoad()
      .then((reply) => {
        setCatalog(reply);
        if (!reply.ok) {
          setError(reply.message || ui('morrow.composer.modelLoadFailed'));
        }
      })
      .catch((failure: unknown) => {
        setError(failure instanceof Error ? failure.message : String(failure));
      })
      .finally(() => setLoading(false));
  }, [onLoad]);

  // The trigger should show the catalogue's display name, not the saved id.
  // DSH loads its model directory at mount; do one silent load here too.
  useEffect(() => {
    if (autoLoaded.current) return;
    autoLoaded.current = true;
    load();
  }, [load]);

  const toggle = (): void => {
    if (disabled || saving) return;
    const next = !open;
    setOpen(next);
    setPane('root');
    setFilter('');
    setStatus(null);
    if (next && catalog === null && !loading) load();
  };

  useEffect(() => {
    if (openSignal === undefined || openSignal <= lastOpenSignal.current) return;
    lastOpenSignal.current = openSignal;
    if (disabled || saving) return;
    setOpen(true);
    setPane('root');
    setFilter('');
    setStatus(null);
    if (catalog === null && !loading) load();
  }, [openSignal, disabled, saving, catalog, loading, load]);

  useEffect(() => {
    if (!open) return undefined;
    const close = (event: MouseEvent): void => {
      if (root.current !== null && !root.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      // Escape layers: a drilled pane goes back to the root before closing.
      if (pane !== 'root') setPane('root');
      else setOpen(false);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', escape);
    };
  }, [open, pane]);

  const currentRow = catalog?.models.find((row) => row.id === model);
  const modelName =
    currentRow !== undefined && currentRow.name.trim() !== '' ? currentRow.name : model;
  const shownModel = modelName === '' ? ui('morrow.composer.modelUnknown') : modelName;
  const shownEffort = effortText(effort);

  const levels =
    currentRow !== undefined && currentRow.reasoningEfforts.length > 0
      ? currentRow.reasoningEfforts
      : ['minimal', 'low', 'medium', 'high'];
  const effortChoices = ['', ...levels];

  const rows = (catalog?.models ?? []).filter((row) => {
    const needle = filter.trim().toLowerCase();
    if (needle === '') return true;
    return row.id.toLowerCase().includes(needle) || row.name.toLowerCase().includes(needle);
  });
  const showSearch = (catalog?.models.length ?? 0) > 4;

  const pickModel = (choice: ProviderCatalogModel): void => {
    if (saving || disabled) return;
    if (choice.id === model) {
      setOpen(false);
      return;
    }
    setSaving(true);
    setError(null);
    onSelect(choice.id)
      .then((reply) => {
        setStatus(ui('morrow.composer.modelSwitched', { v1: reply.model }));
        setOpen(false);
      })
      .catch((failure: unknown) => {
        setError(
          `${ui('morrow.composer.modelSwitchFailed')}: ${
            failure instanceof Error ? failure.message : String(failure)
          }`,
        );
      })
      .finally(() => setSaving(false));
  };

  const pickEffort = (level: string): void => {
    if (saving || disabled || onSelectEffort === undefined) return;
    if (level === effort) {
      setOpen(false);
      return;
    }
    setSaving(true);
    setError(null);
    onSelectEffort(level)
      .then((reply) => {
        setStatus(ui('morrow.composer.effortSwitched', { v1: effortText(reply.effort) }));
        setOpen(false);
      })
      .catch((failure: unknown) => {
        setError(
          `${ui('morrow.composer.effortFailed')}${
            failure instanceof Error ? failure.message : String(failure)
          }`,
        );
      })
      .finally(() => setSaving(false));
  };

  return (
    <div className="mo-model-wrap" ref={root}>
      <button
        type="button"
        className="mo-model-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={ui('morrow.composer.modelSelect')}
        title={shownModel === '' ? ui('morrow.composer.modelSelect') : `${shownModel} · ${ui('morrow.composer.modelSelect')}`}
        disabled={disabled || saving}
        onClick={toggle}
        data-testid="morrow-model-picker"
      >
        <DataIcon />
        <span className="mo-model-trigger-name">{shownModel}</span>
        {effortSupported ? <span className="mo-model-trigger-effort">{shownEffort}</span> : null}
        {saving ? <SpinnerIcon /> : <ChevronDown />}
      </button>
      <span className="mo-visually-hidden" role="status" aria-live="polite">{status ?? ''}</span>

      {open ? (
        pane === 'root' ? (
          <div className="mo-model-menu mo-model-root" role="menu" aria-label={ui('morrow.composer.modelMenu')}>
            <button
              type="button"
              role="menuitem"
              className="mo-model-cell"
              onClick={() => { setPane('model'); }}
            >
              <span className="mo-model-cell-label">{ui('morrow.composer.model')}</span>
              <span className="mo-model-cell-value">{shownModel}</span>
              <ChevronRight />
            </button>
            {effortSupported && onSelectEffort !== undefined ? (
              <button
                type="button"
                role="menuitem"
                className="mo-model-cell"
                data-testid="morrow-model-effort-cell"
                onClick={() => { setPane('effort'); }}
              >
                <span className="mo-model-cell-label">{ui('morrow.composer.effort')}</span>
                <span className="mo-model-cell-value">{shownEffort}</span>
                <ChevronRight />
              </button>
            ) : null}
          </div>
        ) : pane === 'model' ? (
          <div className="mo-model-menu mo-model-pane" role="menu" aria-label={ui('morrow.composer.model')}>
            {showSearch ? (
              <input
                type="search"
                className="mo-model-search"
                value={filter}
                placeholder={ui('settings.provider.catalog.search')}
                aria-label={ui('settings.provider.catalog.search')}
                autoFocus
                onChange={(event) => setFilter(event.target.value)}
              />
            ) : null}
            {error === null ? null : <p className="mo-model-error" role="alert">{error}</p>}
            {loading && catalog === null ? (
              <p className="mo-model-empty">{ui('settings.provider.catalog.loading')}</p>
            ) : null}
            {!loading && catalog !== null && rows.length === 0 ? (
              <p className="mo-model-empty">
                {catalog.models.length === 0
                  ? ui('settings.provider.catalog.empty')
                  : ui('settings.provider.catalog.noMatch')}
              </p>
            ) : null}
            {rows.map((row) => {
              const current = row.id === model;
              const name = row.name.trim() === '' ? row.id : row.name;
              return (
                <button
                  key={row.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={current}
                  className={'mo-model-option' + (current ? ' is-current' : '')}
                  disabled={saving}
                  title={row.id}
                  onClick={() => { pickModel(row); }}
                  data-testid={`morrow-model-option-${row.id}`}
                >
                  <span className="mo-model-option-name">{name}</span>
                  {current ? <span className="mo-model-check"><CheckIcon /></span> : null}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="mo-model-menu mo-model-pane" role="menu" aria-label={ui('morrow.composer.effort')}>
            {error === null ? null : <p className="mo-model-error" role="alert">{error}</p>}
            {effortChoices.map((level) => {
              const current = level === effort;
              return (
                <button
                  key={level === '' ? 'default' : level}
                  type="button"
                  role="menuitemradio"
                  aria-checked={current}
                  className={'mo-model-option' + (current ? ' is-current' : '')}
                  disabled={saving}
                  onClick={() => { pickEffort(level); }}
                  data-testid={`morrow-model-effort-${level === '' ? 'default' : level}`}
                >
                  <span className="mo-model-option-name">{effortText(level)}</span>
                  {current ? <span className="mo-model-check"><CheckIcon /></span> : null}
                </button>
              );
            })}
          </div>
        )
      ) : null}
    </div>
  );
}
