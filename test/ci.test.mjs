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

describe('CI', () => {
  const j = jobs();

  it('a les trois jobs, avec les permissions minimales', () => {
    assert.deepEqual(Object.keys(j), ['verifier', 'publier', 'signer']);
    assert.match(ci, /^permissions: \{\}$/m);
    assert.match(j.verifier, /permissions:\n\s+contents: read\n/);
    for (const name of ['publier', 'signer']) {
      assert.match(j[name], /permissions:\n(?:\s+#.*\n)*\s+contents: write\n/, name);
      assert.match(j[name], /if: github\.ref == 'refs\/heads\/main'/, name);
    }
  });

  it('la clé de signature n’est donnée qu’au job signer, qui ne construit rien et ne lance aucun script tiers', () => {
    assert.equal(ci.match(/secrets\./g).length, 1);
    assert.ok(j.signer.includes('secrets.MIRE_ADDONS_SIGNING_KEY'));
    const r = runs(j.signer);
    assert.ok(r.includes('npm ci --ignore-scripts'));
    assert.ok(!r.some((x) => /npm run (build|install-scripts|validate)|npm test/.test(x)), r.join('\n'));
    assert.match(j.signer, /needs: publier/);
  });

  it('installe sans script et construit avant de valider, dans la vérification et la publication', () => {
    assert.ok(!/npm (ci|install)(?! --ignore-scripts)/.test(ci), 'npm ci sans --ignore-scripts');
    for (const name of ['verifier', 'publier']) {
      const r = runs(j[name]);
      assert.ok(before(r, 'npm ci --ignore-scripts', 'npm run install-scripts'), name);
      assert.ok(before(r, 'npm run install-scripts', 'npm run build'), name);
      assert.ok(before(r, 'npm run build', 'npm run validate'), name);
    }
    assert.ok(before(runs(j.publier), 'npm run validate', 'npm run publish:packages'));
    assert.ok(!/download-artifact/.test(ci), 'jamais un artefact construit ailleurs');
  });

  it('épingle chaque action par SHA de commit', () => {
    const uses = [...ci.matchAll(/uses: (\S+)/g)].map((m) => m[1]);
    assert.ok(uses.length > 0);
    for (const u of uses) assert.match(u, /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/, u);
  });
});
