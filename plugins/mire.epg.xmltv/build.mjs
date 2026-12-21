/**
 * Construction : le Worker isolé de Mire n'a ni Node ni `node_modules`, esbuild intègre donc au module les aides du SDK
 * (`matchTvChannels`, `xmltvTime`, `guideText`). Aucune dépendance npm livrée. Pas de minification : la sortie reste
 * lisible ; elle ne porte ni date ni chemin absolu.
 */
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));

await rm(path.join(here, 'dist'), { recursive: true, force: true });
await build({
  absWorkingDir: here,
  entryPoints: ['src/guide.mjs'],
  outfile: 'dist/guide.mjs',
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  charset: 'utf8',
  logLevel: 'warning',
});
