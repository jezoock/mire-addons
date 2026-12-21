/**
 * Serveur Plex (contribution `sources`, id `src-plex`, P6-10) : un emplacement de la bibliothèque que l'utilisateur a
 * déclaré « Serveur Plex » est lu bibliothèque par bibliothèque (`/library/sections`, puis
 * `/library/sections/{id}/all`), en `GET` seulement. Même modèle que `mire.source.webdav`.
 *
 * Contrat du cœur (`src/main/plugins/bridges.ts`, P5-12 et P6-09a) : les emplacements restent dans la configuration
 * de Mire ; le cœur propose chacun à `handles`, et une adresse acceptée est accordée au plugin (`ctx.http` : son
 * origine exacte et sous son chemin, réseau local compris) tant qu'elle reste dans la bibliothèque. Le plugin ne
 * déclare donc ni hôte ni réseau local. Le jeton est gardé par le cœur, qui l'ajoute lui-même (`X-Plex-Token`) aux
 * requêtes sous cette adresse et à la lecture des fichiers et des affiches : le plugin ne le voit jamais. Rien n'est
 * demandé à plex.tv (aucune connexion à un compte Plex).
 */
import { addressOf, baseOf, container, listAll, reasonOf } from './api.mjs';
import { addElements, SECTIONS } from './items.mjs';
import { translator } from './texts.mjs';

/** Nombre maximal d'éléments d'une analyse (borne du cœur). */
export const MAX_ITEMS = 150000;

/** Types de fichiers lus ici. */
const MEDIA_KINDS = ['video', 'audio', 'image'];
const mediaKinds = (location) => (Array.isArray(location.kinds) ? location.kinds.filter((k) => MEDIA_KINDS.includes(k)) : []);

// Seulement les emplacements que l'utilisateur a déclarés « Serveur Plex ».
const isPlex = (location) =>
  !!location && location.protocol === 'plex' && typeof location.url === 'string' && /^https?:\/\//i.test(location.url) && mediaKinds(location).length > 0;

export default function createSource(ctx) {
  const t = translator(ctx.locale);

  /** Bibliothèques du serveur qui ont les types demandés. */
  async function sectionsOf(base, kinds) {
    let found;
    try {
      found = await container(ctx.http, addressOf(base, '/library/sections'));
    } catch (err) {
      throw new Error(reasonOf(err, t, { first: true }));
    }
    return (Array.isArray(found.Directory) ? found.Directory : []).filter(
      (d) => Object.hasOwn(SECTIONS, d?.type) && kinds.has(SECTIONS[d.type].kind) && /^\d+$/.test(String(d.key)),
    );
  }

  return {
    id: 'src-plex',
    tags: ['remote'],
    handles: (location) => isPlex(location),
    instance: (location) => location.url,
    async scan(location) {
      if (!isPlex(location)) return [];
      const base = baseOf(location.url);
      const out = [];
      const seen = new Set();
      for (const d of await sectionsOf(base, new Set(mediaKinds(location)))) {
        const about = { base, sort: d.type, section: typeof d.title === 'string' ? d.title : '', t };
        const url = addressOf(base, `/library/sections/${d.key}/all`);
        try {
          await listAll(ctx.http, `${url}?type=${SECTIONS[d.type].type}`, (items) => {
            for (const meta of items) addElements(meta, about, out, seen, MAX_ITEMS);
          });
        } catch (err) {
          // Une bibliothèque retirée entre-temps est passée ; toute autre panne garde l'analyse précédente, plutôt que
          // de retirer de la bibliothèque de Mire ce qui n'a pas pu être lu.
          if (err?.status !== 404) throw new Error(reasonOf(err, t, { first: false }));
        }
      }
      return out;
    },
  };
}
