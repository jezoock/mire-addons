/**
 * Petit serveur HTTP local (127.0.0.1 uniquement, zéro dépendance) pour tester
 * `dev/preview.html` et `dist/index.html` dans un navigateur.
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = Number(process.env.PORT ?? 4190);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

const server = createServer(async (req, res) => {
  const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
  const rel = urlPath === '/' ? 'dev/preview.html' : urlPath.replace(/^\/+/, '');
  const target = path.resolve(ROOT, rel);
  if (target !== ROOT && !target.startsWith(`${ROOT}${path.sep}`)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  const st = await stat(target).catch(() => null);
  if (!st || !st.isFile()) {
    res.writeHead(404).end('Not found');
    return;
  }
  const data = await readFile(target);
  const type = MIME[path.extname(target).toLowerCase()] ?? 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    // Indispensable pour <script type="module"> dans un <iframe> sandbox="allow-scripts" (origine opaque).
    'Access-Control-Allow-Origin': '*',
  });
  res.end(data);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Aperçu CRT 90 prêt sur http://127.0.0.1:${PORT}/dev/preview.html`);
});
