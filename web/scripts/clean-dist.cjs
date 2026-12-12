// Vite's `emptyOutDir` deletes `dist/assets` with `fs.rmSync(..., recursive)`,
// which on this Windows host intermittently returns ENOTEMPTY even though the
// directory is ours and empty. Renaming the whole tree first always succeeds
// (the same operation works by hand), so the build gets a fresh `dist` and
// Vite never has to delete a populated one. Old trees are removed best effort;
// a leftover `.dist-old-*` directory is ignored by `web/.gitignore`.
const fs = require('node:fs');
const path = require('node:path');

const web = path.resolve(__dirname, '..');
const dist = path.join(web, 'dist');
if (!fs.existsSync(dist)) process.exit(0);

const old = path.join(
  web,
  `.dist-old-${process.pid}-${Date.now()}`,
);
fs.renameSync(dist, old);
try {
  fs.rmSync(old, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
} catch (error) {
  console.warn(`web: left the previous build at ${old}: ${error.message}`);
}
