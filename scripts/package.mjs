// Builds the release package: dist/socratic-ai-v<version>/ (load unpacked) and dist/socratic-ai-v<version>.zip.
// The release manifest drops the localhost matches that exist only for the automated tests.
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'extension');
const manifest = JSON.parse(fs.readFileSync(path.join(src, 'manifest.json'), 'utf8'));
const name = `socratic-ai-v${manifest.version}`;
const dist = path.join(root, 'dist');
const outDir = path.join(dist, name);
const zipPath = path.join(dist, `${name}.zip`);

fs.rmSync(outDir, { recursive: true, force: true });
fs.rmSync(zipPath, { force: true });
fs.mkdirSync(dist, { recursive: true });
fs.cpSync(src, outDir, { recursive: true, filter: p => !path.basename(p).startsWith('.') });

const isTestHost = m => /^http:\/\/(localhost|127\.0\.0\.1)\//.test(m);
for (const cs of manifest.content_scripts) cs.matches = cs.matches.filter(m => !isTestHost(m));
for (const war of manifest.web_accessible_resources) war.matches = war.matches.filter(m => !isTestHost(m));
fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

execFileSync('zip', ['-qr', '-X', zipPath, '.'], { cwd: outDir });
const kb = (fs.statSync(zipPath).size / 1024).toFixed(1);
console.log(`Built ${path.relative(root, outDir)}/ and ${path.relative(root, zipPath)} (${kb} KB)`);
