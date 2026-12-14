import { readFile, readdir, realpath } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const commonFiles = ['shared/features.js', 'shared/drawingProtocol.js', 'shared/chapterMedia.js', 'shared/characterPortrait.js'];
const required = [...commonFiles, 'shared/chapterParagraphs.js', 'shared/chapterParagraphEditor.js', 'shared/relationshipTypes.js'];
const files = new Set(required);
const hashes = {};
const imports = { frontend: [], backend: [] };

async function resolveSharedImport(importPath) {
  const candidates = path.extname(importPath) ? [importPath] : ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json']
    .map(extension => importPath + extension);
  for (const candidate of candidates) {
    try { return await realpath(candidate); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  throw new Error(`Missing shared import: ${path.relative(root, importPath)}`);
}

async function scan(directory, side) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (['node_modules', 'dist', 'tests', 'scripts', '.git', '.cache'].includes(entry.name)) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) await scan(full, side);
    else if (/\.(js|jsx|mjs|ts|tsx|mts)$/.test(entry.name)) {
      const source = await readFile(full, 'utf8');
      for (const match of source.matchAll(/(?:\bfrom\s+|\bimport\s*(?:\(\s*)?)["'](\.[^"']*\/shared\/[^"']+)["']/g)) {
        const importPath = path.resolve(path.dirname(full), match[1]);
        const resolved = await resolveSharedImport(importPath);
        const relative = path.relative(root, resolved).replaceAll('\\', '/');
        if (!relative.startsWith('shared/')) throw new Error(`Unexpected shared import: ${relative}`);
        files.add(relative);
        imports[side].push({ source: path.relative(root, full).replaceAll('\\', '/'), target: relative });
      }
    }
  }
}
await scan(path.join(root, 'frontend/src'), 'frontend');
await scan(path.join(root, 'backend'), 'backend');
for (const file of files) hashes[file] = createHash('sha256').update(await readFile(path.join(root, file))).digest('hex');
for (const side of Object.keys(imports)) for (const file of commonFiles) {
  if (!imports[side].some(item => item.target === file)) throw new Error(`${side} does not resolve ${file}`);
}
for (const file of required) await import(new URL('../' + file, import.meta.url));
if (process.argv.includes('--committed')) {
  // A release must use committed, unchanged source for both services.
  const git = args => spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
  for (const file of files) {
    if (git(['ls-files', '--error-unmatch', file]).status !== 0) throw new Error(`Release source is untracked: ${file}`);
    if (git(['check-ignore', '--no-index', file]).status === 0) throw new Error(`Release source is ignored: ${file}`);
  }
  if (git(['diff', '--exit-code', 'HEAD', '--', ...files]).status !== 0) throw new Error('Shared release source differs from HEAD.');
  const releasePaths = ['backend', 'frontend', 'shared', 'railway.json', 'railpack.json', 'scripts/check-backend-release.mjs', 'scripts/check-shared-release.mjs'];
  const status = git(['status', '--porcelain', '--untracked-files=normal', '--', ...releasePaths]);
  if (status.status !== 0 || status.stdout.trim()) throw new Error('Frontend/backend release source differs from HEAD.');
  console.log('Shared release commit:', git(['rev-parse', 'HEAD']).stdout.trim());
}
console.log(JSON.stringify({ hashes, imports }, null, 2));
