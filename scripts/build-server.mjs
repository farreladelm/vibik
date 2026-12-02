import { rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, '..');

rmSync(join(repoRoot, 'dist', 'server'), { recursive: true, force: true });
rmSync(join(repoRoot, 'dist', 'shared'), { recursive: true, force: true });

await build({
  entryPoints: [join(repoRoot, 'src', 'server', 'index.ts')],
  outfile: join(repoRoot, 'dist', 'server', 'index.js'),
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  minify: false,
  sourcemap: false,
  logLevel: 'info',
});
