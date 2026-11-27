import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * `npm run icons`
 *
 * Resizes `scripts/icon-source.png` (the pocket-watch-and-scroll artwork) down
 * to every size the browser, iOS and Chrome's "Install as app" ask for, via
 * macOS's built-in `sips` — no image library dependency. Replace
 * scripts/icon-source.png with a new image and re-run this to change the icon.
 */

const SOURCE = resolve(import.meta.dirname, 'icon-source.png');
const OUT_DIR = resolve(import.meta.dirname, '..', 'public');

const SIZES = [16, 32, 180, 192, 512] as const;

mkdirSync(OUT_DIR, { recursive: true });

for (const size of SIZES) {
  const path = resolve(OUT_DIR, `icon-${size}.png`);
  execFileSync('sips', ['-z', String(size), String(size), SOURCE, '--out', path], { stdio: 'pipe' });
  console.log(`wrote ${path}`);
}

console.log('\nIcons regenerated from scripts/icon-source.png.');
