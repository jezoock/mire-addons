// Plateformes de TheGamesDB (identifiants de https://api.thegamesdb.net/#/Platforms/Platforms) d'après le système
// libretro d'une console (celui que Mire envoie avec un jeu de console). Un système absent de la table n'est pas
// filtré : TheGamesDB cherche partout.

export const PLATFORM_PC = 1;

export const TGDB_PLATFORMS = Object.freeze({
  'Nintendo - Nintendo Entertainment System': 7,
  'Nintendo - Super Nintendo Entertainment System': 6,
  'Nintendo - Game Boy': 4,
  'Nintendo - Game Boy Color': 41,
  'Nintendo - Game Boy Advance': 5,
  'Nintendo - Nintendo 64': 3,
  'Nintendo - Nintendo DS': 8,
  'Nintendo - Nintendo 3DS': 4912,
  'Nintendo - GameCube': 2,
  'Nintendo - Wii': 9,
  'Nintendo - Wii U': 38,
  'Sega - Mega Drive - Genesis': 18,
  'Sega - Master System - Mark III': 35,
  'Sega - Game Gear': 20,
  'Sega - Saturn': 17,
  'Sega - Dreamcast': 16,
  'Sony - PlayStation': 10,
  'Sony - PlayStation 2': 11,
  'Sony - PlayStation Portable': 13,
  'NEC - PC Engine - TurboGrafx 16': 34,
  'Atari - 2600': 22,
  'SNK - Neo Geo Pocket Color': 4923,
});

/** Plateforme TheGamesDB d'un système libretro, ou `null`. */
export const platformOf = (system) => (Object.hasOwn(TGDB_PLATFORMS, system) ? TGDB_PLATFORMS[system] : null);
