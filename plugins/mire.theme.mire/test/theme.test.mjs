import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ID = 'mire.theme.mire';
const dir = new URL('../', import.meta.url);
const lire = (rel) => JSON.parse(readFileSync(new URL(rel, dir), 'utf8'));

describe(ID, () => {
  const manifeste = lire('mire-plugin.json');
  const theme = lire('theme.json');

  it('est un plugin de données sans permission ni main, en 1.0.0', () => {
    assert.equal(manifeste.id, ID);
    assert.equal(manifeste.version, '1.0.0');
    assert.equal(manifeste.level, 'data');
    assert.equal(manifeste.permissions, undefined);
    assert.equal(manifeste.main, undefined);
  });

  it('apporte une seule contribution : le thème mire, désigné par son fichier', () => {
    assert.deepEqual(Object.keys(manifeste.contributes), ['themes']);
    assert.deepEqual(manifeste.contributes.themes, [{ id: 'mire', file: 'theme.json' }]);
  });

  it('a l\'identifiant mire', () => {
    assert.equal(theme.id, 'mire');
  });

  // Le thème ne référence aucun fichier : rien à empaqueter d'autre que theme.json.
  it('ne référence aucun fichier (ni images, ni sons, ni police avec file)', () => {
    assert.equal(theme.images, undefined);
    assert.equal(theme.sounds, undefined);
    // `fonts` : { body: { file?, family? }, heading: … } (format des thèmes de Mire).
    for (const [nom, police] of Object.entries(theme.fonts ?? {})) {
      assert.equal(police?.file, undefined, `fonts.${nom}.file`);
    }
  });
});
