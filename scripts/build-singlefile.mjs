/**
 * Zero-dependency bundler: compiles modular ES source files + CSS into a
 * single self-contained playable HTML file (dist/street_viper_td.html).
 */

import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const htmlPath = path.join(root, 'index.html');
const cssPath = path.join(root, 'src/styles.css');

// Topological module order
const jsModules = [
  'src/audio/sfx.js',
  'src/engine/config.js',
  'src/osm/presets.js',
  'src/osm/overpassLoader.js',
  'src/osm/compiler.js',
  'src/assets/embeddedAssets.js',
  'src/engine/game.js',
  'src/render/renderer.js',
  'src/main.js',
];

function stripModuleSyntax(code) {
  return code
    .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^export\s+(?=(const|let|var|function|class|async\s+function)\b)/gm, '');
}

const css = fs.readFileSync(cssPath, 'utf8');
const bundledJs = [
  '(() => {',
  '  "use strict";',
  ...jsModules.map((rel) => {
    const raw = fs.readFileSync(path.join(root, rel), 'utf8');
    return `\n  // === ${rel} ===\n${stripModuleSyntax(raw)}`;
  }),
  '})();',
].join('\n');

// Fail fast if any duplicate top-level identifier or syntax issue exists in the bundle
new Function(bundledJs);

let html = fs.readFileSync(htmlPath, 'utf8');
html = html.replace(
  /<link\s+rel="stylesheet"\s+href="\.\/src\/styles\.css"\s*\/>/,
  () => `<style>\n${css}\n  </style>`
);
html = html.replace(
  /<script\s+type="module"\s+src="\.\/src\/main\.js"><\/script>/,
  () => `<script>\n${bundledJs}\n  </script>`
);

const distDir = path.join(root, 'dist');
fs.mkdirSync(distDir, { recursive: true });
const outFile = path.join(distDir, 'street_viper_td.html');
fs.writeFileSync(outFile, html, 'utf8');
console.log(`Bundled single-file playable HTML -> ${outFile} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);
