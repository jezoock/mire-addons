// Garde-fous de la CI (.github/workflows/ci.yml) : ce qui protège la clé de signature et la chaîne.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../scripts/lib/plugins.mjs';

const ci = readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');

/** Texte de chaque job, d'après l'indentation (deux espaces sous `jobs:`). */
function jobs() {
  const body = ci.slice(ci.indexOf('\njobs:\n') + 7);
  const out = {};
  let name = null;
  for (const line of body.split('\n')) {
    const m = /^ {2}([\w-]+):\s*$/.exec(line);
    if (m) name = m[1];
    else if (name) out[name] = `${out[name] ?? ''}${line}\n`;
  }
  return out;
}

const runs = (job) => [...job.matchAll(/^\s+(?:- )?run: (.+)$/gm)].map((m) => m[1].trim());
const before = (list, a, b) => list.indexOf(a) >= 0 && list.indexOf(a) < list.indexOf(b);

const THIRD_PARTY = /npm run (build|install-scripts|validate|pack)\b|npm test|npm (install|rebuild|exec)\b|npx /;
const writes = (job) => /permissions:\n(?:\s+#.*\n)*\s+contents: write\n/.test(job);

describe('CI', () => {
  const j = jobs();

  it('a les quatre jobs, avec les permissions minimales', () => {
    assert.deepEqual(Object.keys(j), ['verifier', 'construire', 'publier', 'signer']);
    assert.match(ci, /^permissions: \{\}$/m);
    for (const name of ['verifier', 'construire']) assert.match(j[name], /permissions:\n(?:\s+#.*\n)*\s+contents: read\n/, name);
    for (const name of ['construire', 'publier', 'signer']) assert.match(j[name], /if: github\.ref == 'refs\/heads\/main'/, name);
    assert.deepEqual(Object.keys(j).filter((n) => writes(j[n])), ['publier', 'signer']);
    assert.match(j.construire, /needs: verifier/);
    assert.match(j.publier, /needs: construire/);
    assert.match(j.signer, /needs: publier/);
  });

  it('aucun job qui écrit ou a un secret n’exécute de code tiers (construction, scripts d’installation)', () => {
    for (const [name, job] of Object.entries(j)) {
      if (!writes(job) && !job.includes('secrets.')) continue;
      const r = runs(job);
      assert.ok(r.includes('npm ci --ignore-scripts'), name);
      assert.deepEqual(r.filter((x) => THIRD_PARTY.test(x)), [], name);
    }
  });

  it('la clé de signature n’est donnée qu’au job signer', () => {
    assert.equal(ci.match(/secrets\./g).length, 1);
    assert.ok(j.signer.includes('secrets.MIRE_ADDONS_SIGNING_KEY'));
  });

  it('installe sans script et construit avant de valider ; publier ne reçoit que l’artefact de ce passage', () => {
    assert.ok(!/npm (ci|install)(?! --ignore-scripts)/.test(ci), 'npm ci sans --ignore-scripts');
    for (const name of ['verifier', 'construire']) {
      const r = runs(j[name]);
      assert.ok(before(r, 'npm ci --ignore-scripts', 'npm run install-scripts'), name);
      assert.ok(before(r, 'npm run install-scripts', 'npm run build'), name);
      assert.ok(before(r, 'npm run build', 'npm run validate'), name);
    }
    assert.ok(before(runs(j.construire), 'npm run validate', 'npm run pack'));
    assert.match(j.construire, /upload-artifact@[0-9a-f]{40}[^\n]*\n\s+with:\n\s+name: paquets-a-publier\n\s+path: dist\/packages\//);
    assert.match(j.publier, /download-artifact@[0-9a-f]{40}[^\n]*\n\s+with:\n\s+name: paquets-a-publier\n\s+path: dist\/a-publier\n/);
    assert.ok(!/run-id|github-token|repository:/.test(j.publier), 'artefact d’un autre passage ou dépôt');
    assert.ok(runs(j.publier).includes('npm run publish:packages -- dist/a-publier'));
    assert.ok(!/download-artifact/.test(j.signer + j.construire + j.verifier));
  });

  it('épingle chaque action par SHA de commit', () => {
    const uses = [...ci.matchAll(/uses: (\S+)/g)].map((m) => m[1]);
    assert.ok(uses.length > 0);
    for (const u of uses) assert.match(u, /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/, u);
  });
});
