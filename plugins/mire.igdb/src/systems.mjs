// Plateformes d'IGDB (identifiants de https://api-docs.igdb.com/#platform) d'après le système libretro d'une console
// (celui que Mire envoie avec un jeu de console). Un système absent de la table n'est pas filtré : IGDB cherche partout.

export const PLATFORM_PC = 6;

export const IGDB_PLATFORMS = Object.freeze({
  'Nintendo - Nintendo Entertainment System': 18,
  'Nintendo - Super Nintendo Entertainment System': 19,
  'Nintendo - Game Boy': 33,
  'Nintendo - Game Boy Color': 22,
  'Nintendo - Game Boy Advance': 24,
  'Nintendo - Nintendo 64': 4,
  'Nintendo - Nintendo DS': 20,
  'Nintendo - Nintendo 3DS': 37,
  'Nintendo - GameCube': 21,
  'Nintendo - Wii': 5,
  'Nintendo - Wii U': 41,
  'Sega - Mega Drive - Genesis': 29,
  'Sega - Master System - Mark III': 64,
  'Sega - Game Gear': 35,
  'Sega - Saturn': 32,
  'Sega - Dreamcast': 23,
  'Sony - PlayStation': 7,
  'Sony - PlayStation 2': 8,
  'Sony - PlayStation Portable': 38,
  'NEC - PC Engine - TurboGrafx 16': 86,
  'Atari - 2600': 59,
  'SNK - Neo Geo Pocket Color': 120,
});

/** Plateforme IGDB d'un système libretro, ou `null`. */
export const platformOf = (system) => (Object.hasOwn(IGDB_PLATFORMS, system) ? IGDB_PLATFORMS[system] : null);
