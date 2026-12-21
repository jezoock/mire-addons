// Consoles de RetroAchievements (identifiants de https://api-docs.retroachievements.org/v1/get-console-ids.html)
// d'après le système libretro d'une console (celui que Mire envoie avec un jeu de console). Une console absente de la
// table n'a pas de succès chez RetroAchievements (ou n'est pas encore connue de Mire) : aucune fiche.

export const RA_CONSOLES = Object.freeze({
  'Nintendo - Nintendo Entertainment System': 7,
  'Nintendo - Super Nintendo Entertainment System': 3,
  'Nintendo - Game Boy': 4,
  'Nintendo - Game Boy Color': 6,
  'Nintendo - Game Boy Advance': 5,
  'Nintendo - Nintendo 64': 2,
  'Nintendo - Nintendo DS': 18,
  'Nintendo - GameCube': 16,
  'Nintendo - Wii': 19,
  'Sega - Mega Drive - Genesis': 1,
  'Sega - Master System - Mark III': 11,
  'Sega - Game Gear': 15,
  'Sega - Saturn': 39,
  'Sega - Dreamcast': 40,
  'Sony - PlayStation': 12,
  'Sony - PlayStation 2': 21,
  'Sony - PlayStation Portable': 41,
  'NEC - PC Engine - TurboGrafx 16': 8,
  'Atari - 2600': 25,
  'SNK - Neo Geo Pocket Color': 14,
});

/** Console RetroAchievements d'un système libretro, ou `null`. */
export const consoleOf = (system) => (Object.hasOwn(RA_CONSOLES, system) ? RA_CONSOLES[system] : null);
