// Contribution `metadata` `rom` : les jeux de console (voir `provider.mjs`).
import { createProvider } from './provider.mjs';

export default function createMetadata(ctx) {
  return createProvider(ctx, 'rom');
}
