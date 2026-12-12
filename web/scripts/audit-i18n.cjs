const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..', 'src');
const text = fs.readFileSync(path.join(root, 'i18n.ts'), 'utf8').replace(/^\uFEFF/, '');
// The English tables moved to `i18n.en.ts` when they became a lazy chunk. This
// script parses text rather than an AST, so it has to be told where they are:
// reading only `i18n.ts` now finds no translations and reports every CJK value
// as missing, which is a false alarm rather than a finding.
const enText = fs.readFileSync(path.join(root, 'i18n.en.ts'), 'utf8').replace(/^\uFEFF/, '');
const zhStart = text.indexOf('const ZH: Record<string, string> = {');
const zhClose = /\r?\n\};/.exec(text.slice(zhStart));
const zhEnd = zhStart + (zhClose ? zhClose.index : text.length);
const zh = {};
for (const m of text.slice(zhStart, zhEnd).matchAll(/^\s*"((?:[^"\\]|\\.)*)"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,?\s*$/gm)) zh[JSON.parse('"' + m[1] + '"')] = JSON.parse('"' + m[2] + '"');
const enStart = enText.indexOf('const EN_BY_ZH: Record<string, string> = {');
const enClose = /\r?\n\};/.exec(enText.slice(enStart));
const enEnd = enStart + (enClose ? enClose.index : enText.length);
const en = {};
for (const m of enText.slice(enStart, enEnd).matchAll(/^\s*"((?:[^"\\]|\\.)*)"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,?\s*$/gm)) {
  const key = JSON.parse('"' + m[1] + '"');
  const value = JSON.parse('"' + m[2] + '"');
  en[key] = value;
}
const keyedStart = enText.indexOf('const EN_EXTRA: Record<string, string> = {');
const keyedClose = /\r?\n\};/.exec(enText.slice(keyedStart));
const keyedEnd = keyedStart + (keyedClose ? keyedClose.index : enText.length);
const keyedEn = new Set();
for (const m of enText.slice(keyedStart, keyedEnd).matchAll(/"([^"]+)"\s*:/g)) keyedEn.add(m[1]);
const missingEn = Object.entries(zh).filter(([key, value]) => /[\u4e00-\u9fff]/.test(value) && !en[value] && !keyedEn.has(key));

const files = [];
function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      if (name === 'vendor' || name === 'test' || name === 'styles') continue;
      walk(full);
    } else if ((name.endsWith('.ts') || name.endsWith('.tsx')) && !name.includes('.test.') && name !== 'i18n.ts') files.push(full);
  }
}
walk(root);
const usedKeys = [];
for (const file of files) {
  const source = fs.readFileSync(file, 'utf8');
  for (const m of source.matchAll(/\b(?:t|tx|ui)\(\s*["']([^"']+)["']/g)) usedKeys.push({ key: m[1], file: path.relative(root, file).replaceAll('\\', '/') });
}
const unknown = usedKeys.filter((u) => zh[u.key] === undefined);
console.log(JSON.stringify({ zhKeys: Object.keys(zh).length, cjkValues: new Set(Object.values(zh).filter((v) => /[\u4e00-\u9fff]/.test(v))).size, enValues: Object.keys(en).length, missingEn: missingEn.map(([k, v]) => `${k}: ${v}`), usedKeys: usedKeys.length, unknown }, null, 1));
// A report with gaps is a failing gate, not a successful inventory: CI must
// stop when a new Chinese string has no English value or a call site names a
// key the Chinese table does not carry.
if (missingEn.length > 0 || unknown.length > 0) process.exitCode = 1;