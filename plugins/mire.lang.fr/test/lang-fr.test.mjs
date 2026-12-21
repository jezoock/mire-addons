import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readLanguageCatalog } from '@mire/plugin-sdk';

const ID = 'mire.lang.fr';
const dir = new URL('../', import.meta.url);
const brut = (rel) => readFileSync(new URL(rel, dir));
const lire = (rel) => JSON.parse(brut(rel).toString('utf8'));

// Copie octet pour octet de plugins/mire.lang.fr/ de jezoock/mire@086b0de (P6-24a, version 1.0.11) : une correction
// se fait dans Mire, puis on recopie et on met ces empreintes à jour (avec une nouvelle version).
const COPIE = {
  'mire-plugin.json': '7121079b9f4b9ce5a1f9b1de3a555767c24420d36903227b20df1060484b48a8',
  'i18n/en.json': 'ab56bf5a12979fb8d1da4ecc1d3de097e4d46038dcdd3bced7024dbcf3b9cd44',
  'i18n/fr.json': '475382ab22fde55dc0b6327b074028e2e0239e63d94f6d23bcfa5b93975a7f75',
  'languages/fr.json': '49c0d2cf934d4341b822e367fa808a01d83b67b69734b03804d7b8bf362a9832',
};

describe(ID, () => {
  const manifeste = lire('mire-plugin.json');

  it('est la copie exacte du pack de Mire', () => {
    for (const [rel, sha] of Object.entries(COPIE)) assert.equal(createHash('sha256').update(brut(rel)).digest('hex'), sha, rel);
  });

  it('est un plugin de données qui ne contribue que le catalogue français', () => {
    assert.equal(manifeste.id, ID);
    assert.equal(manifeste.level, 'data');
    assert.equal(manifeste.main, undefined);
    assert.equal(manifeste.permissions, undefined);
    assert.deepEqual(manifeste.contributes, { languages: [{ id: 'fr', file: 'languages/fr.json' }] });
  });

  it('a un package.json conforme au dépôt', () => {
    const pkg = lire('package.json');
    assert.equal(pkg.name, ID);
    assert.equal(pkg.private, true);
    assert.equal(pkg.version, undefined);
    assert.deepEqual(pkg.files, ['mire-plugin.json', 'i18n/', 'languages/']);
  });

  it('aucun texte écarté face au catalogue anglais de Mire (sdk/reference/en.json)', () => {
    const reference = JSON.parse(readFileSync(new URL('../../../sdk/reference/en.json', import.meta.url), 'utf8'));
    const r = readLanguageCatalog(lire('languages/fr.json'), reference, 'fr');
    assert.deepEqual(r.issues, []);
    assert.deepEqual(r.dropped, []);
    assert.equal(r.catalog.meta.code, 'fr');
    assert.ok(r.translated > 0 && r.translated <= r.total);
  });
});
