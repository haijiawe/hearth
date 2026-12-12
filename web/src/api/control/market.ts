// `GET /api/market` and the three write routes behind the settings market.
//
// The server owns the files; this module only types the wire shape and refuses
// to invent a row it did not receive. Installed rows and index rows are the
// same shape on purpose: the fields an endpoint does not know stay empty.

export interface MarketBundle {
  name: string;
  version: string;
  description: string;
  tarball: string;
  size: number;
  platform: string;
  fitsThisHost: boolean;
  installedAt: string;
  files: number;
  path: string;
  sha256: string;
}

export interface MarketReport {
  root: string;
  bundles: MarketBundle[];
}

export interface MarketSearchReply {
  query: string;
  host: string;
  bundles: MarketBundle[];
}

export interface MarketMutationReply {
  name: string;
  version: string;
  message: string;
}

export interface MarketSearchRequest {
  index: string;
  query: string;
}

export interface MarketInstallRequest {
  index: string;
  name: string;
  force?: boolean;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function bundle(value: unknown): MarketBundle | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  const name = text(row.name);
  if (name === '') return null;
  return {
    name,
    version: text(row.version),
    description: text(row.description),
    tarball: text(row.tarball),
    size: count(row.size),
    platform: text(row.platform),
    fitsThisHost: row.fitsThisHost === true,
    installedAt: text(row.installedAt),
    files: count(row.files),
    path: text(row.path),
    sha256: text(row.sha256),
  };
}

function bundles(value: unknown): MarketBundle[] {
  if (!Array.isArray(value)) return [];
  const out: MarketBundle[] = [];
  for (const raw of value) {
    const parsed = bundle(raw);
    if (parsed !== null) out.push(parsed);
  }
  return out;
}

export function parseMarket(value: unknown): MarketReport {
  const body = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  return { root: text(body.root), bundles: bundles(body.bundles) };
}

export function parseMarketSearch(value: unknown): MarketSearchReply {
  const body = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  return { query: text(body.query), host: text(body.host), bundles: bundles(body.bundles) };
}

export function parseMarketMutation(value: unknown): MarketMutationReply | null {
  if (typeof value !== 'object' || value === null) return null;
  const body = value as Record<string, unknown>;
  const name = text(body.name);
  if (name === '') return null;
  return { name, version: text(body.version), message: text(body.message) };
}
