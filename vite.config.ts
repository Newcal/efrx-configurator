import { defineConfig, type Plugin } from 'vite';
import preact from '@preact/preset-vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const version: string = pkg.version;

/** Writes dist/sw.js with every built file precached, so the installed app works offline from first launch. */
function serviceWorker(): Plugin {
  return {
    name: 'efrx-sw',
    apply: 'build',
    closeBundle() {
      const dist = 'dist';
      const files: string[] = [];
      const walk = (dir: string) => readdirSync(dir).forEach(f => {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (!p.endsWith('sw.js')) files.push('./' + relative(dist, p).split('\\').join('/'));
      });
      walk(dist);
      const src = readFileSync('src/sw.template.js', 'utf8')
        .replace('__CACHE__', `efrx-${version}-${Date.now().toString(36)}`)
        .replace('__FILES__', JSON.stringify(['./', ...files.filter(f => f !== './index.html'), './index.html']));
      writeFileSync(join(dist, 'sw.js'), src);
      // Read by the update prompt to name the new version; not precached
      const changes = JSON.parse(readFileSync('src/changelog.json', 'utf8')) as { version: string; items: string[] }[];
      writeFileSync(join(dist, 'version.json'), JSON.stringify({ version, built: new Date().toISOString(), items: changes.find(c => c.version === version)?.items ?? [] }));
    },
  };
}

export default defineConfig(({ mode }) => {
  const single = mode === 'single';
  // One self-contained file served by EFRX GCS on the SIYI remote (engineer mode), talking MAVLink over its WebSocket bridge
  const embed = mode === 'embed';
  const oneFile = single || embed;
  return {
    base: './',
    define: { __APP_VERSION__: JSON.stringify(version), __SINGLE__: JSON.stringify(single), __EMBED__: JSON.stringify(embed) },
    publicDir: oneFile ? false : 'public',
    plugins: [preact(), ...(oneFile ? [viteSingleFile()] : [serviceWorker()])],
    build: {
      outDir: single ? 'dist-single' : embed ? 'dist-embed' : 'dist',
      assetsInlineLimit: oneFile ? 100_000_000 : 4096,
      target: 'es2022',
      chunkSizeWarningLimit: 1200,
    },
  };
});
