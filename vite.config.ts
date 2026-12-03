import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

/**
 * PWA: build tugagach dist/ dagi barcha fayllardan oldindan kesh ro'yxati va kontent hash'idan
 * versiya yasab, pwa/sw.js shablonini dist/sw.js ga yozadi. Har yangi build = yangi kesh.
 */
function pwaPlugin(): Plugin {
  let outDir = 'dist';
  let root = '.';
  return {
    name: 'ironline-pwa-sw',
    apply: 'build',
    configResolved(c) {
      root = c.root;
      outDir = resolve(c.root, c.build.outDir);
    },
    closeBundle() {
      const files: string[] = [];
      const walk = (dir: string): void => {
        for (const name of readdirSync(dir)) {
          const p = join(dir, name);
          if (statSync(p).isDirectory()) walk(p);
          else if (name !== 'sw.js' && !name.startsWith('.')) files.push(relative(outDir, p).split('\\').join('/'));
        }
      };
      walk(outDir);
      files.sort();
      const hash = createHash('sha256');
      for (const f of files) hash.update(f).update(readFileSync(join(outDir, f)));
      const version = hash.digest('hex').slice(0, 12);
      const precache = ['./', ...files.map((f) => `./${f}`)];
      const sw = readFileSync(resolve(root, 'pwa/sw.js'), 'utf8')
        .replace("'__VERSION__'", JSON.stringify(version))
        .replace('__PRECACHE__;', `${JSON.stringify(precache)};`);
      if (sw.includes('__VERSION__') || sw.includes('__PRECACHE__')) throw new Error('pwa/sw.js: shablon belgilari topilmadi');
      writeFileSync(join(outDir, 'sw.js'), sw);
    },
  };
}

export default defineConfig({
  // Nisbiy yo'llar: o'yin istalgan papkada (masalan GitHub Pages /repo/) ishlaydi
  base: './',
  plugins: [viteSingleFile(), pwaPlugin()],
  build: { target: 'es2020' },
  // ngrok tunnel orqali kirish (subdomen har safar o'zgaradi — nuqta bilan boshlangani barcha subdomenlarni qamraydi)
  server: { allowedHosts: ['.ngrok-free.app', '.ngrok.app', '.ngrok.io'] },
  preview: { allowedHosts: ['.ngrok-free.app', '.ngrok.app', '.ngrok.io'] },
});
