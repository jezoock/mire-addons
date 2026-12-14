/**
 * Stockage WebDAV (contribution `sources`, id `src-webdav`, P6-12) : un emplacement de la bibliothèque que
 * l'utilisateur a déclaré « Stockage WebDAV » (Nextcloud, ownCloud, NAS…) est parcouru dossier par dossier, par des
 * requêtes `PROPFIND` (lecture seule). Même modèle que `mire.source.http`.
 *
 * Contrat du cœur (`src/main/plugins/bridges.ts`, P5-12 et P6-12a) : les emplacements restent dans la configuration
 * de Mire ; le cœur propose chacun à `handles`, et une adresse acceptée est accordée au plugin (`ctx.http` : son
 * origine exacte et sous son chemin, réseau local compris) tant qu'elle reste dans la bibliothèque. Le plugin ne
 * déclare donc ni hôte ni réseau local. L'identifiant et le mot de passe, s'il y en a, sont gardés par le cœur, qui
 * les ajoute lui-même aux requêtes sous cette adresse et à la lecture des fichiers : le plugin ne les voit jamais et
 * les éléments s'ouvrent par leur adresse, sans identifiants.
 */
import { crawl } from './crawl.mjs';
import { pageElements } from './page.mjs';
import { translator } from './texts.mjs';

/** Nombre maximal d'éléments d'une analyse (borne du cœur). */
export const MAX_ITEMS = 150000;

/** Types de fichiers lus ici. */
const MEDIA_KINDS = ['video', 'audio', 'image'];
const mediaKinds = (location) => (Array.isArray(location.kinds) ? location.kinds.filter((k) => MEDIA_KINDS.includes(k)) : []);

// Seulement les emplacements que l'utilisateur a déclarés WebDAV : une adresse web ordinaire reste à `mire.source.http`.
const isWebdav = (location) =>
  !!location && location.protocol === 'webdav' && typeof location.url === 'string' && /^https?:\/\//i.test(location.url) && mediaKinds(location).length > 0;

export default function createSource(ctx) {
  const t = translator(ctx.locale);
  return {
    id: 'src-webdav',
    tags: ['remote'],
    handles: (location) => isWebdav(location),
    instance: (location) => location.url,
    async scan(location) {
      if (!isWebdav(location)) return [];
      const kinds = new Set(mediaKinds(location));
      const out = [];
      await crawl(ctx.http, location.url, (_dirUrl, dirName, files) => pageElements(dirName, files, kinds, out, MAX_ITEMS), { t });
      return out;
    },
  };
}
