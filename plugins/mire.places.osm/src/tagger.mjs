/**
 * Lieux des photos (contribution `taggers`, id `places`, P6-23) : ville et pays d'une photo d'après sa position, par
 * OpenStreetMap (Nominatim).
 *
 * Contrat du cœur : la contribution déclare `needs: ["latitude", "longitude"]` (P6-23a) ; elle n'est appelée que pour
 * un élément qui a ces infos (posées par `mire.tags.exif` quand sa lecture de la position est activée, ou saisies à la
 * main), par lots de 16.
 *
 * Données personnelles : rien n'est lu ni envoyé tant que le réglage `findPlaces` est désactivé (par défaut) ; ensuite,
 * seules des coordonnées arrondies à environ 1 km partent, et seulement pour des images.
 */
import { createGeocoder } from './geocoder.mjs';
import { infosOf, roundedPosition } from './nominatim.mjs';

/** Réglage qui autorise les demandes (désactivé par défaut, voir le manifeste). */
export const PLACES_SETTING = 'findPlaces';

/** Position arrondie d'une image, ou `null`. */
export function photoPosition(e) {
  if (!Array.isArray(e?.tags) || !e.tags.includes('image')) return null;
  return roundedPosition(e.infos?.latitude, e.infos?.longitude);
}

/**
 * Tag automatique. `ctx` : contexte du plugin (`http`, `storage`, `settings`, `log`, `locale`) ; `options` : horloge
 * des tests. Aucune erreur ne remonte au cœur (elle désactiverait le plugin).
 */
export default function createTagger(ctx, options = {}) {
  const allowed = () => ctx.settings.get(PLACES_SETTING) === true;
  const geocoder = createGeocoder(ctx, { allowed, ...options });
  return {
    id: 'places',
    async compute(e) {
      try {
        if (!allowed()) return null;
        const position = photoPosition(e);
        if (!position) return null;
        const infos = infosOf(await geocoder.lookup(position), ctx.locale);
        return infos ? { infos } : null;
      } catch {
        return null;
      }
    },
  };
}
