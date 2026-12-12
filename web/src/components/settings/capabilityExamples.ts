// Starter examples for the Skills and MCP panels.
//
// These are content, not magic: a skill example is exactly what the create
// form writes into `<name>/SKILL.md`; an MCP example is exactly the fields the
// add form saves into config.json. The operator can edit every field before
// writing anything, and clicking an example never installs or connects a
// server on its own.
import { getLocale } from '../../i18n';

export interface LocalizedText {
  zh: string;
  en: string;
}

export interface SkillExample {
  id: string;
  name: string;
  label: LocalizedText;
  description: LocalizedText;
  body: LocalizedText;
}

export interface McpDraftSeed {
  name?: string;
  transport?: string;
  program?: string;
  args?: string;
  url?: string;
  env?: string;
  headers?: string;
  timeoutMs?: string;
}

export interface McpExample {
  id: string;
  label: LocalizedText;
  summary: LocalizedText;
  seed: McpDraftSeed;
}

export function localized(value: LocalizedText): string {
  return getLocale() === 'en' ? value.en : value.zh;
}

export const SKILL_EXAMPLES: readonly SkillExample[] = [
  {
    id: 'diff-review',
    name: 'diff-review',
    label: { zh: '代码审查', en: 'Code review' },
    description: {
      zh: '审查当前工作区的改动，报告回归风险、缺失测试与可复现证据，不直接改代码。',
      en: 'Review the current working-tree changes and report regression risk, missing tests and reproducible evidence without editing code.',
    },
    body: {
      zh: `# 代码审查

用户要求审查当前改动时使用。

1. 先读 \`git diff\` 与它触碰的文件，不凭文件名猜内容。
2. 每条问题写出文件、行号、失败方式和严重度；只报告这次改动引入或激活的问题。
3. 跑最小相关的测试或检查；跑不起来就明说，不用“看起来没问题”代替。
4. 除非用户要求，否则不改代码；最后按“必须修 / 建议修 / 可以不修”分组。`,
      en: `# Diff review

Use this when the user asks for a review of the current changes.

1. Read \`git diff\` and the files it touches; do not infer behavior from file names.
2. For each finding, cite the file and line, explain the failure mode, and rate severity. Report only what this change introduced or activated.
3. Run the smallest relevant test or check; if it cannot run, say so instead of claiming it looks fine.
4. Do not edit code unless asked. Group the result into "must fix", "should fix" and "optional".`,
    },
  },
  {
    id: 'session-retro',
    name: 'session-retro',
    label: { zh: '自我进化复盘', en: 'Self-evolution retro' },
    description: {
      zh: '从会话日志复盘一次工作回合，找出重复摩擦，交付一个最小改进并用同一任务复测。',
      en: 'Review one turn from the session log, find repeated friction, ship one small improvement and re-test it on the same task.',
    },
    body: {
      zh: `# 自我进化复盘

一次较大的工作回合结束后，用户问“哪里还能变好”时使用。

1. 读 \`<dataDir>/sessions/<id>.jsonl\` 里这一回合的事件，不凭记忆复盘。
2. 找重复摩擦：被拒绝的工具调用、重试的命令、缺失的上下文、手工步骤。
3. 只选一个能本地修掉的摩擦，做最小且持久的改动。
4. 用同一个任务或同一道门禁复测，前后各留一条证据；没有证据就不说“变快了”。
5. 同类流程出现两次以上，就固化成新技能，而不是继续写在正文里。`,
      en: `# Self-evolution retro

Use this after a substantial turn when the user asks what should improve.

1. Read the events of that turn from \`<dataDir>/sessions/<id>.jsonl\`; do not rely on memory.
2. Find repeated friction: rejected tool calls, retried commands, missing context, manual steps.
3. Pick one friction that can be fixed locally and make the smallest durable change.
4. Re-run the same task or gate and keep one before/after piece of evidence. Do not claim it got faster without evidence.
5. If the same flow repeats twice, capture it as a new skill instead of leaving it in prose.`,
    },
  },
  {
    id: 'office-delivery',
    name: 'office-delivery',
    label: { zh: '文档交付', en: 'Office delivery' },
    description: {
      zh: '用内置 office CLI 写并读回 DOCX/XLSX/PPTX，报告实际字段，不交付空文件。',
      en: 'Write DOCX/XLSX/PPTX with the built-in office CLI, read it back and report real fields instead of shipping an empty file.',
    },
    body: {
      zh: `# Office 文档交付

任务要产出 DOCX、XLSX 或 PPTX 时使用。

1. 先探测 \`hearth office --help\` 或任务的完整二进制路径。
2. 一个文档一个 JSON spec，再跑 \`hearth office write\`。
3. 用 \`hearth office read --json\` 读回，检查段落、工作表或幻灯片。
4. 只报告真的读到的字段；退出码为 0 不等于文件写全了。
5. 需要 LibreOffice 而 \`hearth doctor\` 说缺失时，明确拒绝，不写 0 字节文件。`,
      en: `# Office delivery

Use this when a task produces DOCX, XLSX or PPTX.

1. Probe \`hearth office --help\` or the full binary path used by the host.
2. Write one JSON spec per document, then run \`hearth office write\`.
3. Read it back with \`hearth office read --json\` and check paragraphs, sheets or slides.
4. Report only the fields actually read; exit code 0 does not prove the file is complete.
5. When LibreOffice is required but \`hearth doctor\` reports it missing, refuse instead of writing a zero-byte file.`,
    },
  },
];

export const MCP_EXAMPLES: readonly McpExample[] = [
  {
    id: 'filesystem',
    label: { zh: '文件系统', en: 'Filesystem' },
    summary: {
      zh: '官方参考服务器；最后一个参数是目录，`.` 表示宿主当前工作目录，也可以换成绝对路径。',
      en: 'Official reference server. The last argument is a directory; `.` means the host working directory and can be replaced with an absolute path.',
    },
    seed: {
      name: 'filesystem',
      transport: 'stdio',
      program: 'npx',
      args: '-y\n@modelcontextprotocol/server-filesystem\n.',
      timeoutMs: '30000',
    },
  },
  {
    id: 'memory',
    label: { zh: '记忆', en: 'Memory' },
    summary: {
      zh: '官方参考服务器，本地知识图谱；不需要账号，数据留在本机。',
      en: 'Official reference server with a local knowledge graph. No account needed; data stays on this machine.',
    },
    seed: {
      name: 'memory',
      transport: 'stdio',
      program: 'npx',
      args: '-y\n@modelcontextprotocol/server-memory',
      timeoutMs: '30000',
    },
  },
  {
    id: 'sequential-thinking',
    label: { zh: '顺序思考', en: 'Sequential thinking' },
    summary: {
      zh: '官方参考服务器，把复杂任务拆成可检查的推理步骤。',
      en: 'Official reference server that turns a complex task into inspectable reasoning steps.',
    },
    seed: {
      name: 'sequential-thinking',
      transport: 'stdio',
      program: 'npx',
      args: '-y\n@modelcontextprotocol/server-sequential-thinking',
      timeoutMs: '30000',
    },
  },
  {
    id: 'own-server',
    label: { zh: '自己写一个', en: 'Build your own' },
    summary: {
      zh: '从空白 stdio 配置开始：把入口换成你的脚本，实现 initialize 与 tools/list，再用“测试连接”验收。',
      en: 'Start from a blank stdio entry: point it at your script, implement initialize and tools/list, then verify with Test connection.',
    },
    seed: {
      name: 'my-mcp',
      transport: 'stdio',
      program: 'node',
      args: 'path/to/server.js',
      timeoutMs: '30000',
    },
  },
];
