/**
 * Build the Slack Memo site into docs/ without touching the other apps that
 * live under the same published folder.
 *
 * `docs/` is the GitHub Pages root for this repository, and it also hosts
 *   docs/gud  — GUD Tesla HUD demo
 *   docs/yt   — YT Sub (YouTube subtitles on G2)
 * Vite empties its outDir, so those folders are moved aside for the build and
 * put back afterwards. Add a new sub-app here when one is published.
 */
import { existsSync } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';

const KEEP = ['gud', 'yt'];

const stashed = [];
for (const name of KEEP) {
  const dir = `docs/${name}`;
  const stash = `.docs-${name}-stash`;
  await rm(stash, { recursive: true, force: true });
  if (existsSync(dir)) {
    await rename(dir, stash);
    stashed.push(name);
  }
}

const result = spawnSync('npx', ['vite', 'build'], { stdio: 'inherit' });

for (const name of stashed) {
  await rm(`docs/${name}`, { recursive: true, force: true });
  await rename(`.docs-${name}-stash`, `docs/${name}`);
}

if ((result.status ?? 1) !== 0) process.exit(result.status ?? 1);
console.log(stashed.length ? `Built docs/ (preserved: ${stashed.join(', ')})` : 'Built docs/');
