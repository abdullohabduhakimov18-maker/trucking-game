// Builds a bundler-free static copy into build/: compiled ES modules + an import map for three.js.
// Usage: node scripts/build-static.mjs   (needs `tsc` on PATH; Vite users can run `npm run build` instead)
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, readdirSync, statSync, copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';

const root = join(dirname(new URL(import.meta.url).pathname), '..');
const out = join(root, 'build');
rmSync(out, { recursive: true, force: true });
execSync('tsc -p .typecheck/tsconfig.json', { cwd: root, stdio: 'inherit' });

const walk = (dir) => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));
for (const file of walk(join(out, 'js'))) {
  const src = readFileSync(file, 'utf8').replace(/from '(\.{1,2}\/[^']+)'/g, (_, p) => `from '${p}.js'`);
  writeFileSync(file, src);
}
mkdirSync(out, { recursive: true });
copyFileSync(join(root, 'src/ui/styles.css'), join(out, 'styles.css'));
const html = readFileSync(join(root, 'index.html'), 'utf8')
  .replace('/src/ui/styles.css', 'styles.css')
  .replace('<script type="module" src="/src/main.ts"></script>',
    '<script type="importmap">{"imports":{"three":"https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js","three/addons/":"https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/"}}</script>\n  <script type="module" src="js/main.js"></script>');
writeFileSync(join(out, 'index.html'), html);
console.log('Static build written to build/');
