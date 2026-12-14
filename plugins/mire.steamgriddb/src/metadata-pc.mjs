// Contribution `metadata` `pc` : les jeux PC (voir `provider.mjs`).
import { createProvider } from './provider.mjs';

export default function createMetadata(ctx) {
  return createProvider(ctx, 'pc');
}
