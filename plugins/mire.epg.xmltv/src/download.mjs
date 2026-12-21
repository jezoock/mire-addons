/**
 * Téléchargement d'un guide XMLTV, borné en taille et en durée : lu en octets (`responseType: 'bytes'`), décompressé
 * s'il est en gzip (`.xml.gz` servi tel quel), décodé d'après l'encodage qu'il annonce, puis lu morceau par morceau.
 * La taille décompressée est bornée elle aussi. La lecture rend la main régulièrement : une demande de Mire reçue
 * pendant ce temps reçoit sa réponse.
 */
import { createXmltvReader, GuideRefused } from './xmltv.mjs';

export const DOWNLOAD_LIMITS = Object.freeze({
  /** Délai de la requête (le plus long que Mire permette). */
  timeout: 60000,
  /** Taille reçue : 64 Mio, le plus que Mire relaie. */
  bytes: 64 * 1024 * 1024,
  /** Taille décompressée. */
  unpacked: 256 * 1024 * 1024,
  /** Morceau d'un guide non compressé, et rythme auquel la lecture rend la main. */
  slice: 256 * 1024,
  pause: 1024 * 1024,
});

/** Échec d'un téléchargement ; `reason` choisit le message (`status`, `tooBig`, `invalid`, `declaration`). */
export class DownloadFailed extends Error {
  constructor(reason, status) {
    super(reason);
    this.reason = reason;
    this.status = status;
  }
}

const isGzip = (b) => b.length > 2 && b[0] === 0x1f && b[1] === 0x8b;

async function* slices(bytes, size) {
  for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size);
}

// Lecture abandonnée (guide trop gros, refusé) : rien à annuler, la décompression s'arrête d'elle-même dès que plus
// rien n'est lu (contre-pression). Annuler en cours de route lève une erreur que rien ne rattrape sous Node.
async function* gunzip(bytes) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  for (;;) {
    const { done, value } = await reader.read().catch(() => {
      throw new DownloadFailed('invalid');
    });
    if (done) return;
    yield value;
  }
}

/** Décodeur d'après les premiers octets : marque d'ordre, sinon `encoding` de la déclaration XML, sinon UTF-8. */
export function decoderFor(head) {
  if (head[0] === 0xff && head[1] === 0xfe) return new TextDecoder('utf-16le');
  if (head[0] === 0xfe && head[1] === 0xff) return new TextDecoder('utf-16be');
  const start = String.fromCharCode(...head.subarray(0, 200));
  const label = /<\?xml[^>]*?encoding\s*=\s*["']([\w.:-]{1,40})["']/.exec(start)?.[1];
  try {
    // Une déclaration en UTF-16 sans marque d'ordre est lisible en octets simples : ce n'est pas de l'UTF-16.
    if (label && !/^utf-?16/i.test(label)) return new TextDecoder(label);
  } catch {
    // Encodage inconnu : UTF-8.
  }
  return new TextDecoder('utf-8');
}

const join = (a, b) => {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
};

/** Lit un guide reçu en octets ; `options` : celles de `createXmltvReader`. */
export async function readGuide(bytes, options, limits = DOWNLOAD_LIMITS) {
  const reader = createXmltvReader(options);
  let decoder = null;
  let head = new Uint8Array(0);
  let total = 0;
  let since = 0;
  try {
    for await (const chunk of isGzip(bytes) ? gunzip(bytes) : slices(bytes, limits.slice)) {
      total += chunk.length;
      if (total > limits.unpacked) throw new DownloadFailed('tooBig');
      if (!decoder) {
        head = join(head, chunk);
        if (head.length < 200) continue;
        decoder = decoderFor(head);
        reader.write(decoder.decode(head, { stream: true }));
      } else reader.write(decoder.decode(chunk, { stream: true }));
      since += chunk.length;
      if (since >= limits.pause) {
        since = 0;
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    if (!decoder) {
      decoder = decoderFor(head);
      reader.write(decoder.decode(head, { stream: true }));
    }
    reader.write(decoder.decode());
    return reader.end();
  } catch (err) {
    if (err instanceof GuideRefused) throw new DownloadFailed(err.reason);
    throw err;
  }
}

/** Télécharge et lit le guide à `url` (l'adresse saisie dans les réglages, que Mire accorde au plugin). */
export async function downloadGuide(http, url, options, limits = DOWNLOAD_LIMITS) {
  const r = await http.request(url, { responseType: 'bytes', timeout: limits.timeout, maxBytes: limits.bytes });
  if (r.status < 200 || r.status > 299) throw new DownloadFailed('status', r.status);
  return readGuide(r.bytes, options, limits);
}
