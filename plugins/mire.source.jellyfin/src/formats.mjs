// Formats reconnus, repris du cœur de Mire (`packages/shared/src/media-formats.ts`) : l'hôte isolé n'importe pas le
// cœur. Le lecteur de Mire choisit comment lire un fichier d'après l'extension de son adresse : l'adresse de flux en
// porte donc une (`stream.mkv`), tirée du conteneur que le serveur annonce.

export const EXT = {
  video: ['.mp4', '.m4v', '.mkv', '.webm', '.mov', '.ogv', '.avi', '.wmv', '.flv', '.ts', '.m2ts', '.mts', '.mpg', '.mpeg', '.vob', '.3gp', '.divx', '.rmvb'],
  audio: ['.mp3', '.flac', '.wav', '.ogg', '.oga', '.opus', '.m4a', '.aac', '.wma', '.aiff', '.aif', '.ape', '.mka'],
};

/**
 * Extension (avec le point) d'un conteneur annoncé par le serveur (`mkv`, `mov,mp4,m4a`…) : la première reconnue pour
 * ce type de média, ou `null`.
 */
export function extensionOf(container, kind) {
  for (const part of String(container ?? '').toLowerCase().split(',')) {
    const ext = `.${part.trim()}`;
    if (EXT[kind].includes(ext)) return ext;
  }
  return null;
}
