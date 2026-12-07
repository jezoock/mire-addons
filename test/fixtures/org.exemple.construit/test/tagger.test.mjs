// Le plugin d'essai se teste sur sa sortie construite (ce qui part dans le paquet), pas sur ses sources.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

describe('org.exemple.construit (sortie construite)', () => {
  it('pose le tag cpp d’après le titre, avec la dépendance intégrée', async () => {
    const { default: createTagger } = await import('../dist/tagger.mjs');
    const t = createTagger();
    assert.equal(t.id, 'construit');
    assert.deepEqual(t.compute({ title: 'Apprendre le C++' }), { tags: ['cpp'] });
    assert.equal(t.compute({ title: 'Apprendre le C' }), null);
  });
});
