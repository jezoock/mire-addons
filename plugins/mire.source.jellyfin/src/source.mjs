/**
 * Serveur Jellyfin ou Emby (contribution `sources`, id `src-jellyfin`, P6-09) : un emplacement de la bibliothèque que
 * l'utilisateur a déclaré « Serveur Jellyfin ou Emby » (`protocol: 'jellyfin'`, P6-09a) est lu par l'API du serveur
 * (`GET /Items`, lecture seule). Même modèle que `mire.source.webdav`.
 *
 * Contrat du cœur (`src/main/plugins/bridges.ts`, P5-12, P6-12a et P6-09a) : les emplacements restent dans la
 * configuration de Mire ; le cœur propose chacun à `handles`, et une adresse acceptée est accordée au plugin (`ctx.http` :
 * son origine exacte et sous son chemin, réseau local compris). Le plugin ne déclare donc ni hôte ni réseau local, et
 * n'a aucun réglage. La clé d'API du serveur est saisie avec l'adresse ; le cœur la garde, l'ajoute lui-même
 * (`X-Emby-Token`, `GET` et `HEAD` seulement) aux requêtes sous cette adresse et à la lecture des fichiers : le plugin
 * ne la voit jamais et ne la met dans aucune adresse (les éléments s'ouvrent par leur adresse nue).
 */
import { listItems, rootOf, ITEM_TYPES } from './api.mjs';
import { elementOf } from './items.mjs';
import { translator } from './texts.mjs';

/** Nombre maximal d'éléments d'une analyse (borne du cœur). */
export const MAX_ITEMS = 150000;

/** Types de fichiers lus ici (les images d'un serveur ne sont que des illustrations). */
const MEDIA_KINDS = ['video', 'audio'];
const mediaKinds = (location) => (Array.isArray(location.kinds) ? location.kinds.filter((k) => MEDIA_KINDS.includes(k)) : []);

// Seulement les emplacements que l'utilisateur a déclarés « Serveur Jellyfin ou Emby » : une adresse web ordinaire
// reste à `mire.source.http`.
const isJellyfin = (location) =>
  !!location && location.protocol === 'jellyfin' && typeof location.url === 'string' && /^https?:\/\//i.test(location.url) && mediaKinds(location).length > 0;

export default function createSource(ctx) {
  const t = translator(ctx.locale);
  return {
    id: 'src-jellyfin',
    tags: ['remote'],
    handles: (location) => isJellyfin(location),
    instance: (location) => location.url,
    async scan(location) {
      if (!isJellyfin(location)) return [];
      const kinds = new Set(mediaKinds(location));
      const root = rootOf(location.url);
      const host = new URL(root).host;
      const types = [...kinds].flatMap((k) => ITEM_TYPES[k]);
      const out = [];
      const seen = new Set();
      await listItems(
        ctx.http,
        root,
        types,
        (items, prefix) => {
          for (const item of items) {
            const e = elementOf(item, { root, prefix, kinds, host });
            if (e && !seen.has(e.key) && out.length < MAX_ITEMS) {
              seen.add(e.key);
              out.push(e);
            }
          }
          return out.length < MAX_ITEMS;
        },
        { t },
      );
      return out;
    },
  };
}
