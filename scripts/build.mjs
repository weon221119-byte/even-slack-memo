/**
 * Build the Slack Memo site into docs/ without touching docs/gud.
 *
 * `docs/` is the published folder for this app (GitHub Pages root), but the same
 * repository also hosts the GUD demo at docs/gud. Vite empties its outDir, so
 * GUD is moved aside for the duration of the build and put back afterwards.
 */
import { existsSync } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';

const GUD = 'docs/gud';
const STASH = '.docs-gud-stash';

await rm(STASH, { recursive: true, force: true });
const hadGud = existsSync(GUD);
if (hadGud) await rename(GUD, STASH);

const result = spawnSync('npx', ['vite', 'build'], { stdio: 'inherit' });

if (hadGud) {
  await rm(GUD, { recursive: true, force: true });
  await rename(STASH, GUD);
}

if ((result.status ?? 1) !== 0) process.exit(result.status ?? 1);
console.log(hadGud ? 'Built docs/ (docs/gud preserved)' : 'Built docs/');
