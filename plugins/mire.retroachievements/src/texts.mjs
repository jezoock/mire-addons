// Messages du plugin montrés par Mire. Ce sont ceux de la section `retroachievements` de i18n/fr.json et i18n/en.json
// (un test vérifie qu'ils sont identiques) : l'hôte isolé ne lit pas les catalogues, le code les embarque.

const TEXTS = {
  fr: {
    skipped: 'jeux (compte RetroAchievements absent)',
    noKey: 'Ajoutez votre nom d’utilisateur et votre clé d’API web RetroAchievements dans les réglages du plugin RetroAchievements pour chercher les succès.',
    keyRefused: 'Compte RetroAchievements refusé. Vérifiez le nom d’utilisateur et la clé d’API web dans les réglages du plugin RetroAchievements.',
    unreachable: 'RetroAchievements est injoignable. Vérifiez la connexion Internet.',
    busy: 'RetroAchievements reçoit trop de demandes. Réessayez dans un moment.',
    status: 'RetroAchievements a répondu avec le code {status}.',
    unknownSystemConfig: 'Système de la console inconnu : ajoutez « system » dans sa configuration.',
    unknownSystem: 'Système de la console inconnu : indiquez-le avec « Modifier la console ».',
    summary: 'Succès : {count} ({points} points).',
    progress: 'Votre progression : {earned} sur {count} ({percent} %), {earnedPoints} points sur {points}.',
    hardcore: 'Débloqués en mode hardcore : {hardcore}.',
    none: 'Aucun succès débloqué pour l’instant.',
    complete: 'Tous les succès sont débloqués. Bravo !',
    todo: 'À débloquer : {list}.',
    candidate: '{console}, {count} succès',
  },
  en: {
    skipped: 'games (RetroAchievements account missing)',
    noKey: 'Add your RetroAchievements username and web API key in the RetroAchievements plugin settings to look up achievements.',
    keyRefused: 'RetroAchievements account refused. Check the username and web API key in the RetroAchievements plugin settings.',
    unreachable: 'Can’t reach RetroAchievements. Check your internet connection.',
    busy: 'RetroAchievements is receiving too many requests. Try again in a moment.',
    status: 'RetroAchievements responded with code {status}.',
    unknownSystemConfig: 'Unknown console system: add "system" to its configuration.',
    unknownSystem: 'Unknown console system: set it with "Edit console".',
    summary: 'Achievements: {count} ({points} points).',
    progress: 'Your progress: {earned} of {count} ({percent}%), {earnedPoints} points out of {points}.',
    hardcore: 'Unlocked in hardcore mode: {hardcore}.',
    none: 'No achievement unlocked yet.',
    complete: 'Every achievement is unlocked. Well done!',
    todo: 'Still to unlock: {list}.',
    candidate: '{console}, {count} achievements',
  },
};

export const TEXT_CATALOGS = TEXTS;

/** Traduction d'après la langue de l'interface (`fr`, `fr-BE`… → français ; sinon anglais). */
export function translator(locale) {
  const lang = /^fr\b/i.test(String(locale || '')) ? 'fr' : 'en';
  return (key, vars = {}) => TEXTS[lang][key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
}
