/**
 * Géocodage inverse de Nominatim (OpenStreetMap) : ce qui est envoyé, et ce qui est gardé de la réponse.
 *
 * Seules les coordonnées arrondies partent. La langue de l'interface n'est pas envoyée (`accept-language: *`) : les
 * noms traduits arrivent tous (`namedetails`), et le choix se fait sur cet ordinateur.
 */

export const ENDPOINT = 'https://nominatim.openstreetmap.org/reverse';

/** Deux décimales : un carré d'environ 1 km de côté. */
export function roundCoordinate(value) {
  // « + 0 » : jamais « -0.00 ».
  return (Math.round(value * 100) / 100 + 0).toFixed(2);
}

/** Position utilisable, arrondie (`{ lat, lon }`, textes), ou `null`. */
export function roundedPosition(latitude, longitude) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  // « 0, 0 » : position absente écrite par certains appareils.
  if (latitude === 0 && longitude === 0) return null;
  return { lat: roundCoordinate(latitude), lon: roundCoordinate(longitude) };
}

/** Adresse de la requête ; `zoom=10` : la ville, pas la rue. */
export function reverseUrl({ lat, lon }) {
  const query = new URLSearchParams({ format: 'jsonv2', lat, lon, zoom: '10', addressdetails: '1', namedetails: '1' });
  return `${ENDPOINT}?${query}`;
}

/** Texte d'une réponse : sans caractère de contrôle, borné. */
function text(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
}

/**
 * Ce qui est gardé d'une réponse : `city` (nom local), `names` (noms de la ville dans les langues `languages`), `code`
 * (pays, deux lettres) et `country`. `{}` pour un endroit sans adresse (en mer), `null` pour une réponse illisible.
 */
export function placeOf(json, languages = []) {
  if (!json || typeof json !== 'object') return null;
  if (json.error) return {};
  const address = json.address;
  if (!address || typeof address !== 'object') return null;
  const place = {};
  const city = text(address.city || address.town || address.village || address.municipality);
  if (city) {
    place.city = city;
    // Les noms traduits sont ceux du lieu rendu : à ne prendre que s'il s'agit de la ville.
    if (text(json.name) === city) {
      const names = {};
      for (const lang of languages) {
        const name = text(json.namedetails?.[`name:${lang}`]);
        if (name) names[lang] = name;
      }
      if (Object.keys(names).length) place.names = names;
    }
  }
  const code = text(address.country_code).toUpperCase();
  if (/^[A-Z]{2}$/.test(code)) place.code = code;
  const country = text(address.country);
  if (country) place.country = country;
  return place;
}

/** Langue de base d'un code (`fr-CA` → `fr`). */
export const baseLanguage = (locale) => String(locale || 'en').toLowerCase().split('-')[0];

/** Nom de la ville pour une langue : traduit, sinon local (en anglais s'il n'est pas en alphabet latin). */
function cityName(place, lang) {
  const { city, names = {} } = place;
  if (!city) return undefined;
  if (names[lang]) return names[lang];
  return /\p{Script=Latin}/u.test(city) ? city : (names.en ?? city);
}

/** Nom du pays pour une langue, d'après son code ; à défaut, celui de la réponse. */
function countryName(place, lang) {
  if (place.code) {
    try {
      const name = new Intl.DisplayNames([lang], { type: 'region', fallback: 'none' }).of(place.code);
      if (name) return name;
    } catch {
      // Code ou langue inconnus : le nom de la réponse.
    }
  }
  return place.country;
}

/** Infos d'un lieu gardé, ou `null` s'il n'en donne aucune. */
export function infosOf(place, locale) {
  if (!place) return null;
  const lang = baseLanguage(locale);
  const infos = {};
  const city = cityName(place, lang);
  if (city) infos.city = city;
  const country = countryName(place, lang);
  if (country) infos.country = country;
  return Object.keys(infos).length ? infos : null;
}
