// Débit limité : requêtes lancées ensemble, espacées. Horloge simulée, aucune minuterie réelle.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLimiter, INTERVAL_MS } from '../src/client.mjs';
import { fakeClock } from './helpers.mjs';

test('requêtes lancées ensemble : espacées de l’intervalle, dans l’ordre ; un échec ne bloque pas les suivantes', async () => {
  const clock = fakeClock();
  const limit = createLimiter(INTERVAL_MS, clock);
  const times = [];
  const failed = limit(async () => {
    throw new Error('panne');
  });
  await Promise.all([1, 2, 3].map((n) => limit(async () => times.push([n, clock.now()]))));
  await assert.rejects(failed, /panne/);
  assert.deepEqual(
    times.map(([n, x]) => [n, x - times[0][1]]),
    [
      [1, 0],
      [2, INTERVAL_MS],
      [3, 2 * INTERVAL_MS],
    ],
  );
});
