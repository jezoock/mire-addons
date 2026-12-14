// Systèmes de ScreenScraper (`systemeid`, liste de https://www.screenscraper.fr/) d'après le système libretro d'une
// console (celui que Mire envoie avec un jeu de console). Un système absent de la table n'est pas filtré :
// ScreenScraper cherche partout.

export const SS_SYSTEMS = Object.freeze({
  'Nintendo - Nintendo Entertainment System': 3,
  'Nintendo - Family Computer Disk System': 106,
  'Nintendo - Super Nintendo Entertainment System': 4,
  'Nintendo - Game Boy': 9,
  'Nintendo - Game Boy Color': 10,
  'Nintendo - Virtual Boy': 11,
  'Nintendo - Game Boy Advance': 12,
  'Nintendo - Nintendo 64': 14,
  'Nintendo - Nintendo DS': 15,
  'Nintendo - Nintendo 3DS': 17,
  'Nintendo - GameCube': 13,
  'Nintendo - Wii': 16,
  'Nintendo - Wii U': 18,
  'Sega - Mega Drive - Genesis': 1,
  'Sega - Master System - Mark III': 2,
  'Sega - 32X': 19,
  'Sega - Mega-CD - Sega CD': 20,
  'Sega - Game Gear': 21,
  'Sega - Saturn': 22,
  'Sega - Dreamcast': 23,
  'Sony - PlayStation': 57,
  'Sony - PlayStation 2': 58,
  'Sony - PlayStation Portable': 61,
  'NEC - PC Engine - TurboGrafx 16': 31,
  'NEC - PC Engine SuperGrafx': 105,
  'NEC - PC Engine CD - TurboGrafx-CD': 114,
  'Atari - 2600': 26,
  'Atari - 7800': 41,
  'Atari - Jaguar': 27,
  'Atari - Lynx': 28,
  'SNK - Neo Geo Pocket': 25,
  'SNK - Neo Geo Pocket Color': 82,
  'Bandai - WonderSwan': 45,
  'Bandai - WonderSwan Color': 46,
  'Coleco - ColecoVision': 48,
  'Mattel - Intellivision': 115,
});

/** Système ScreenScraper d'un système libretro, ou `null`. */
export const systemOf = (system) => (Object.hasOwn(SS_SYSTEMS, system) ? SS_SYSTEMS[system] : null);
