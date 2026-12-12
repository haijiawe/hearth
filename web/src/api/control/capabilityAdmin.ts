// The write half of the capabilities section: skills on disk and MCP entries in
// config.json. Both are owned by the CLI; this module only types what the server
// answers, and refuses to invent an entry the server did not send.

export interface SkillEntry {
  name: string;
  description: string;
  root: string;
  dir: string;
  path: string;
  enabled: boolean;
}

export interface SkillsReport {
  roots: string[];
  skills: SkillEntry[];
}

export interface SkillDetail {
  name: string;
  description: string;
  body: string;
  root: string;
  dir: string;
  path: string;
  enabled: boolean;
}

export interface McpEntry {
  name: string;
  transport: string;
  command: string[];
  url: string;
  env: string[];
  headers: Record<string, string>;
  timeoutMs: number;
  enabled: boolean;
  complete: boolean;
  problem: string;
}

export interface McpReport {
  servers: McpEntry[];
}

export interface MutationReply {
  name: string;
  enabled: boolean;
  message: string;
}

export interface SkillInstallRequest {
  from: string;
  rename?: string;
  force?: boolean;
}

export interface SkillUpdateRequest {
  description: string;
  /** The markdown after the frontmatter; omitted leaves the body alone. */
  body?: string;
  /** Non-empty moves the directory and frontmatter name together. */
  newName?: string;
}

export interface SkillRootsUpdateRequest {
  roots: string[];
}

export interface McpInstallRequest {
  name: string;
  transport?: string;
  command?: string[];
  url?: string;
  env?: string[];
  headers?: Record<string, string>;
  timeoutMs?: number;
}

export interface McpUpdateRequest {
  name: string;
  /** Non-empty moves the entry key after a conflict check. */
  newName?: string;
  transport?: string;
  command?: string[];
  url?: string;
  env?: string[];
  headers?: Record<string, string>;
  timeoutMs?: number;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function pairs(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (typeof item === 'string') out[key] = item;
  }
  return out;
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
}

export function parseSkills(value: unknown): SkillsReport {
  const body = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const skills: SkillEntry[] = [];
  for (const raw of Array.isArray(body.skills) ? body.skills : []) {
    if (typeof raw !== 'object' || raw === null) continue;
    const row = raw as Record<string, unknown>;
    const name = text(row.name);
    if (name === '') continue;
    skills.push({
      name,
      description: text(row.description),
      root: text(row.root),
      dir: text(row.dir),
      path: text(row.path),
      enabled: row.enabled !== false,
    });
  }
  return { roots: strings(body.roots), skills };
}

export function parseSkillDetail(value: unknown): SkillDetail | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  const name = text(row.name);
  if (name === '') return null;
  return {
    name,
    description: text(row.description),
    body: text(row.body),
    root: text(row.root),
    dir: text(row.dir),
    path: text(row.path),
    enabled: row.enabled !== false,
  };
}

export function parseMcp(value: unknown): McpReport {
  const body = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const servers: McpEntry[] = [];
  for (const raw of Array.isArray(body.servers) ? body.servers : []) {
    if (typeof raw !== 'object' || raw === null) continue;
    const row = raw as Record<string, unknown>;
    const name = text(row.name);
    if (name === '') continue;
    servers.push({
      name,
      transport: text(row.transport),
      command: strings(row.command),
      url: text(row.url),
      env: strings(row.env),
      headers: pairs(row.headers),
      timeoutMs: count(row.timeoutMs),
      enabled: row.enabled !== false,
      complete: row.complete === true,
      problem: text(row.problem),
    });
  }
  return { servers };
}

export function parseMutation(value: unknown): MutationReply | null {
  if (typeof value !== 'object' || value === null) return null;
  const body = value as Record<string, unknown>;
  const name = text(body.name);
  if (name === '') return null;
  return { name, enabled: body.enabled === true, message: text(body.message) };
}
