/**
 * Processus auxiliaire de `modules.mjs`, lancé avec `--experimental-vm-modules` : lit sur l'entrée standard un objet
 * JSON { chemin: source } et écrit { chemin: { specifiers } | { error } }, les imports statiques de chaque module ESM
 * tels que les lit le moteur JavaScript de Node (`vm.SourceTextModule`). Les modules sont seulement analysés, jamais
 * liés ni exécutés.
 */
import vm from 'node:vm';

const chunks = [];
for await (const c of process.stdin) chunks.push(c);
const sources = JSON.parse(Buffer.concat(chunks).toString('utf8'));
const out = {};
for (const [file, source] of Object.entries(sources)) {
  try {
    const m = new vm.SourceTextModule(source, { identifier: file });
    // `moduleRequests` (Node 24) remplace `dependencySpecifiers` (Node 22).
    out[file] = { specifiers: m.moduleRequests ? m.moduleRequests.map((r) => r.specifier) : [...m.dependencySpecifiers] };
  } catch (err) {
    out[file] = { error: err.message };
  }
}
process.stdout.write(JSON.stringify(out));
