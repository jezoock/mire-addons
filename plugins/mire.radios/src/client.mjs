/**
 * Client de l'annuaire Radio Browser (api.radio-browser.info).
 *
 * L'annuaire est servi par plusieurs serveurs équivalents. Sa documentation recommande de découvrir la liste par le
 * DNS (`all.api.radio-browser.info`) ; un plugin ne le peut pas : chaque hôte Internet doit être déclaré un par un
 * dans `permissions.hosts`. On en déclare donc trois, dans trois pays différents (Allemagne, Finlande, Pays-Bas), et
 * on bascule de l'un à l'autre en cas de panne. Trois suffisent pour qu'une panne isolée ne rende pas le plugin muet,
 * et chaque hôte de plus serait une permission de plus à faire accepter.
 *
 * Identité : Mire envoie lui-même son `User-Agent` (`Mire/1.0 (lecteur multimédia personnel)`) et écarte celui qu'un
 * plugin voudrait y mettre ; il n'y figure aucune donnée personnelle (ni nom, ni adresse, ni identifiant d'appareil).
 */

/** Serveurs de l'annuaire, les mêmes que `permissions.hosts` du manifeste (un test le vérifie). */
export const SERVERS = Object.freeze(['de1.api.radio-browser.info', 'fi1.api.radio-browser.info', 'nl1.api.radio-browser.info']);

/** Délai d'une requête, par serveur : trois serveurs au pire restent sous la minute que Mire laisse à une analyse. */
export const TIMEOUT = 12000;

/** Adresse d'une recherche de stations (`/json/stations/search`), paramètres vides omis. */
export function searchUrl(server, params) {
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') query.set(k, String(v));
  return `https://${server}/json/stations/search?${query}`;
}

/**
 * Cherche des stations : essaie les serveurs l'un après l'autre à partir de `start`, et rend la liste du premier qui
 * répond correctement (un tableau). Lève une erreur si aucun ne répond (la source la rattrape : voir `source.mjs`).
 */
export async function searchStations(ctx, params, start = 0) {
  const failures = [];
  for (let i = 0; i < SERVERS.length; i++) {
    const server = SERVERS[(start + i) % SERVERS.length];
    try {
      const list = await ctx.http.getJson(searchUrl(server, params), { timeout: TIMEOUT, headers: { accept: 'application/json' } });
      if (Array.isArray(list)) return list;
      failures.push(`${server}: unexpected answer`);
    } catch (err) {
      failures.push(`${server}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  throw new Error(`Radio Browser: no server answered (${failures.join('; ')}).`);
}
