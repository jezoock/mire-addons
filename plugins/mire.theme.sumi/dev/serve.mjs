/**
 * Serveur HTTP local de prévisualisation pour Sumi Pastel :
 * - sert `dev/` à la racine (`/`) ;
 * - sert `dist/` sous `/theme/` avec exactement l’en-tête CSP strict de Mire ;
 * - génère des images SVG locales sous `/theme/_core/image/<nom>` pour respecter `img-src 'self'` sans `data:`.
 */
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);
const DIST_DIR = path.join(ROOT, 'dist');

export const STRICT_THEME_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self'",
  "media-src 'self'",
  "connect-src 'none'",
  "object-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

const MIME_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.svg', 'image/svg+xml; charset=utf-8'],
  ['.webp', 'image/webp'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.woff2', 'font/woff2'],
]);

const ARTWORK_PALETTES = [
  ['#f4d5df', '#d7ecea', '#1d1920'],
  ['#cfe7dd', '#dceaf2', '#17221d'],
  ['#e5dcf4', '#f4d9e4', '#1f1a28'],
  ['#24293d', '#4b8f9c', '#f4efe9'],
  ['#f5e4d3', '#d7e8df', '#26201c'],
  ['#dce8f5', '#f2d9e6', '#1c222b'],
];

function escapeXml(value) {
  return value.replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&apos;',
  }[ch]));
}

function mockImageSvg(name) {
  const clean = name.replace(/[^a-zA-Z0-9._-]/g, '');
  let hash = 0;
  for (let i = 0; i < clean.length; i++) hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
  const [bgA, bgB, ink] = ARTWORK_PALETTES[hash % ARTWORK_PALETTES.length];
  const isBackdrop = clean.includes('backdrop');
  const width = isBackdrop ? 960 : 400;
  const height = isBackdrop ? 540 : 600;
  const label = escapeXml(clean.replace(/\.\w+$/, ''));
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    '<defs>',
    `<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bgA}"/><stop offset="100%" stop-color="${bgB}"/></linearGradient>`,
    '</defs>',
    `<rect width="${width}" height="${height}" fill="url(#g)"/>`,
    `<circle cx="${Math.round(width * 0.72)}" cy="${Math.round(height * 0.28)}" r="${Math.round(Math.min(width, height) * 0.22)}" fill="${ink}" fill-opacity="0.08"/>`,
    `<rect x="24" y="24" width="${width - 48}" height="${height - 48}" rx="18" fill="none" stroke="${ink}" stroke-opacity="0.18" stroke-width="2"/>`,
    `<text x="${Math.round(width / 2)}" y="${Math.round(height / 2)}" text-anchor="middle" font-family="sans-serif" font-size="22" font-weight="700" fill="${ink}" fill-opacity="0.72">${label}</text>`,
    '</svg>',
  ].join('');
}

function safeJoin(baseDir, relPath) {
  const decoded = decodeURIComponent(relPath.split('?')[0]);
  const normalized = path.posix.normalize(`/${decoded}`).slice(1);
  const abs = path.resolve(baseDir, normalized);
  if (abs !== baseDir && !abs.startsWith(baseDir + path.sep)) return null;
  return abs;
}

async function serveFile(res, absPath, { csp = false } = {}) {
  const info = await stat(absPath).catch(() => null);
  if (!info || !info.isFile()) return false;
  const ext = path.extname(absPath).toLowerCase();
  const contentType = MIME_TYPES.get(ext) ?? 'application/octet-stream';
  const data = await readFile(absPath);
  const headers = {
    'Content-Type': contentType,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  };
  if (csp) headers['Content-Security-Policy'] = STRICT_THEME_CSP;
  res.writeHead(200, headers);
  res.end(data);
  return true;
}

function parsePort(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--port' && argv[i + 1]) {
      return Number(argv[i + 1]);
    }
  }
  return Number(process.env.PORT || 4179);
}

const port = parsePort(process.argv.slice(2));

const server = http.createServer(async (req, res) => {
  try {
    const urlPath = (req.url || '/').split('?')[0];

    if (urlPath === '/favicon.ico') {
      res.writeHead(204, { 'Cache-Control': 'no-store' });
      res.end();
      return;
    }

    if (urlPath.startsWith('/theme/_core/image/')) {
      const name = urlPath.slice('/theme/_core/image/'.length);
      if (!name || name.includes('/') || name.includes('..')) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'image/svg+xml; charset=utf-8',
        'Content-Security-Policy': STRICT_THEME_CSP,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      });
      res.end(mockImageSvg(name));
      return;
    }

    if (urlPath === '/theme' || urlPath.startsWith('/theme/')) {
      const rel = urlPath === '/theme' || urlPath === '/theme/' ? 'index.html' : urlPath.slice('/theme/'.length);
      const abs = safeJoin(DIST_DIR, rel);
      if (abs && (await serveFile(res, abs, { csp: true }))) return;
      res.writeHead(404, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Security-Policy': STRICT_THEME_CSP,
      });
      res.end('Not found in dist/');
      return;
    }

    const rel = urlPath === '/' ? 'preview.html' : urlPath.slice(1);
    const abs = safeJoin(HERE, rel);
    if (abs && (await serveFile(res, abs))) return;

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(err instanceof Error ? err.message : 'Internal error');
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Aperçu Sumi Pastel disponible sur http://127.0.0.1:${port}/`);
});
