import { fileTypeFromBuffer } from 'file-type';

/**
 * Upload type allow-list and content sniffing (M2-FILE-01, M2-SEC-02).
 *
 * Only these types are accepted: raster images, PDF, office formats (OOXML, ODF, legacy binary) and
 * CSV (an import file may also be `.txt` / `.tsv` text, stored as CSV: `IMPORT_TEXT_MIMES`). SVG, HTML, XML, scripts and archives are NOT on the list and cannot be declared;
 * an OOXML or ODF file must BE one (its zip central directory is read), a plain zip under an office name is refused. A declared
 * content type is a CLAIM: it must match the filename extension, and the first bytes of the stored
 * object must be of the claimed format (`sniffContent`, checked when the client confirms the upload
 * and again before the object is ever served). Everything is served with a type taken from this table,
 * never from the bytes or the filename, as `attachment` unless it is a re-encodable raster image.
 */
export type TypeFamily = 'image' | 'pdf' | 'ooxml' | 'odf' | 'cfb' | 'csv';

export interface AllowedType {
  mime: string;
  /** Lower-case extensions (without the dot) a file of this type may carry. */
  extensions: readonly string[];
  family: TypeFamily;
  /** MIME types `file-type` may report for genuine content of this type. */
  sniffed: readonly string[];
  /** OOXML: the folder of the main part (`word/`, `xl/`, `ppt/`) the package must have. */
  zipPart?: string;
}

const OOXML = (name: string, mime: string, part: string): AllowedType => ({
  mime,
  extensions: [name],
  family: 'ooxml',
  // `file-type` reports plain `zip` when the identifying entries are not among the first ones; the zip's central
  // directory must then show an OOXML package (`[Content_Types].xml` and the type's part folder): a plain zip is
  // refused (security review 2026-12-16).
  sniffed: [mime, 'application/zip'],
  zipPart: part,
});
const ODF = (name: string, mime: string): AllowedType => ({
  mime,
  extensions: [name],
  family: 'odf',
  // an ODF package starts with its stored `mimetype` entry (which `file-type` reads); a plain zip is refused
  sniffed: [mime],
});

export const ALLOWED_TYPES: readonly AllowedType[] = [
  { mime: 'image/jpeg', extensions: ['jpg', 'jpeg'], family: 'image', sniffed: ['image/jpeg'] },
  { mime: 'image/png', extensions: ['png'], family: 'image', sniffed: ['image/png'] },
  { mime: 'image/webp', extensions: ['webp'], family: 'image', sniffed: ['image/webp'] },
  { mime: 'image/gif', extensions: ['gif'], family: 'image', sniffed: ['image/gif'] },
  { mime: 'application/pdf', extensions: ['pdf'], family: 'pdf', sniffed: ['application/pdf'] },
  OOXML('docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'word/'),
  OOXML('xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xl/'),
  OOXML(
    'pptx',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'ppt/',
  ),
  ODF('odt', 'application/vnd.oasis.opendocument.text'),
  ODF('ods', 'application/vnd.oasis.opendocument.spreadsheet'),
  ODF('odp', 'application/vnd.oasis.opendocument.presentation'),
  {
    mime: 'application/msword',
    extensions: ['doc'],
    family: 'cfb',
    sniffed: ['application/x-cfb'],
  },
  {
    mime: 'application/vnd.ms-excel',
    extensions: ['xls'],
    family: 'cfb',
    sniffed: ['application/x-cfb'],
  },
  {
    mime: 'application/vnd.ms-powerpoint',
    extensions: ['ppt'],
    family: 'cfb',
    sniffed: ['application/x-cfb'],
  },
  { mime: 'text/csv', extensions: ['csv'], family: 'csv', sniffed: [] },
];

const BY_MIME = new Map(ALLOWED_TYPES.map((t) => [t.mime, t]));

/** Types `sharp` can read, re-encode and thumbnail (never SVG). */
export const THUMBNAIL_MIMES: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

/** Parameters (`; charset=utf-8`) and case are not part of the type. */
export function normalizeMime(value: string): string {
  return value.split(';')[0]!.trim().toLowerCase();
}

export function findAllowedType(contentType: string): AllowedType | undefined {
  return BY_MIME.get(normalizeMime(contentType));
}

export const isImageMime = (mime: string): boolean => findAllowedType(mime)?.family === 'image';
export const isThumbnailable = (mime: string): boolean => THUMBNAIL_MIMES.has(normalizeMime(mime));

/** Raster images are shown inline; everything else is a download. */
export function dispositionFor(mime: string): 'inline' | 'attachment' {
  return isImageMime(mime) ? 'inline' : 'attachment';
}

/** The extension of a filename, lower-case, or `''`. */
export function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot > 0 && dot < filename.length - 1 ? filename.slice(dot + 1).toLowerCase() : '';
}

export type TypeCheck = { ok: true; type: AllowedType } | { ok: false; reason: string };

/**
 * A text file for the importer (attachment kind `import_file`; M2-IMP-10, ED-40) may also be named `.txt` or
 * `.tsv` (Excel's "Unicode text" export is a tab-delimited `.txt`) and be declared as plain or tab-separated
 * text. It is the CSV family all the same: stored and served as `text/csv` (the upload instructions carry
 * that type) and sniffed as CSV text. Other kinds of attachment keep `.csv` only; `text/plain` is not on
 * the general allow-list.
 */
export const IMPORT_TEXT_MIMES: readonly string[] = [
  'text/csv',
  'text/plain',
  'text/tab-separated-values',
];
export const IMPORT_TEXT_EXTENSIONS: readonly string[] = ['csv', 'tsv', 'txt'];

/** Declared type and filename: allow-listed, and the extension fits the type. */
export function checkDeclaredType(
  contentType: string,
  filename: string,
  opts: { importFile?: boolean } = {},
): TypeCheck {
  if (opts.importFile && IMPORT_TEXT_MIMES.includes(normalizeMime(contentType))) {
    const ext = extensionOf(filename);
    if (!IMPORT_TEXT_EXTENSIONS.includes(ext)) {
      return {
        ok: false,
        reason: `The file name extension "${ext || '(none)'}" does not match a text file for import (expected ${IMPORT_TEXT_EXTENSIONS.map((e) => `.${e}`).join(', ')}).`,
      };
    }
    return { ok: true, type: BY_MIME.get('text/csv')! };
  }
  const type = findAllowedType(contentType);
  if (!type) {
    return {
      ok: false,
      reason: `Files of type "${normalizeMime(contentType).slice(0, 100)}" are not accepted. Allowed: images (JPEG, PNG, WebP, GIF), PDF, Office documents and CSV.`,
    };
  }
  const ext = extensionOf(filename);
  if (!type.extensions.includes(ext)) {
    return {
      ok: false,
      reason: `The file name extension "${ext || '(none)'}" does not match ${type.mime} (expected ${type.extensions.map((e) => `.${e}`).join(' or ')}).`,
    };
  }
  return { ok: true, type };
}

/** How many leading bytes `sniffContent` needs (OOXML detection looks at the first zip entries). */
export const SNIFF_BYTES = 256 * 1024;

/** UTF-8 byte order mark as a decoded character. */
const BOM = String.fromCharCode(0xfeff);
const MARKUP = /^\s*(?:<\?xml|<!doctype|<html|<svg|<script|<head|<body|<iframe|<meta|<style)/i;
const EMBEDDED_MARKUP = /<\s*(?:script|svg|html|iframe|object|embed)\b/i;

/** Reads bytes `start..end` (inclusive) of the stored object: the zip check reads the central directory at the end. */
export interface ObjectReader {
  size: number;
  read(start: number, end: number): Promise<Buffer>;
}

/** The end-of-central-directory record is in the last 22 bytes plus a comment of at most 65,535. */
const EOCD_WINDOW = 22 + 65_535;
/** A central directory larger than this is not an office document's (a few thousand entries at most). */
const CENTRAL_DIRECTORY_MAX = 4 * 1024 * 1024;
const ZIP_ENTRIES_MAX = 50_000;

export interface ZipDirectory {
  names: string[];
  /** Some entry has the zip encryption flag (general purpose bit 0). */
  encrypted: boolean;
}

/**
 * The entry names of a zip, from its central directory (read through `reader`, nothing extracted). `null` when the
 * bytes are not a well-formed zip this check can read (no end record, ZIP64, a directory out of bounds or too large).
 */
export async function readZipDirectory(reader: ObjectReader): Promise<ZipDirectory | null> {
  const { size } = reader;
  if (size < 22) return null;
  const tailStart = Math.max(0, size - EOCD_WINDOW);
  const tail = await reader.read(tailStart, size - 1);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const entries = tail.readUInt16LE(eocd + 10);
  const cdSize = tail.readUInt32LE(eocd + 12);
  const cdOffset = tail.readUInt32LE(eocd + 16);
  // ZIP64 markers: an office document never needs them here (uploads are at most 100 MiB)
  if (entries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) return null;
  if (cdSize === 0 || cdSize > CENTRAL_DIRECTORY_MAX || cdOffset + cdSize > size) return null;
  const cd = await reader.read(cdOffset, cdOffset + cdSize - 1);
  const names: string[] = [];
  let encrypted = false;
  let at = 0;
  while (at + 46 <= cd.length && names.length < ZIP_ENTRIES_MAX) {
    if (cd.readUInt32LE(at) !== 0x02014b50) return null;
    const flags = cd.readUInt16LE(at + 8);
    const nameLen = cd.readUInt16LE(at + 28);
    const extraLen = cd.readUInt16LE(at + 30);
    const commentLen = cd.readUInt16LE(at + 32);
    if (at + 46 + nameLen > cd.length) return null;
    names.push(cd.subarray(at + 46, at + 46 + nameLen).toString('utf8'));
    if (flags & 1) encrypted = true;
    at += 46 + nameLen + extraLen + commentLen;
  }
  return { names, encrypted };
}

/** A reader over a buffer that holds the whole object (tests, small files). */
export const bufferReader = (buf: Buffer): ObjectReader => ({
  size: buf.length,
  read: async (start, end) => buf.subarray(start, end + 1),
});

/** OOXML / ODF: the zip's central directory must show the package the type claims. */
async function checkOfficePackage(type: AllowedType, reader: ObjectReader): Promise<TypeCheck> {
  const dir = await readZipDirectory(reader).catch(() => null);
  const kind = type.family === 'ooxml' ? 'Office Open XML' : 'OpenDocument';
  if (!dir)
    return { ok: false, reason: `The content is not a readable ${kind} file (${type.mime}).` };
  if (dir.encrypted)
    return {
      ok: false,
      reason: `The file holds encrypted zip entries, which a ${kind} file never has; it cannot be checked.`,
    };
  const names = new Set(dir.names);
  const valid =
    type.family === 'ooxml'
      ? names.has('[Content_Types].xml') && dir.names.some((n) => n.startsWith(type.zipPart ?? ''))
      : names.has('mimetype') && names.has('META-INF/manifest.xml');
  if (!valid)
    return {
      ok: false,
      reason: `The content is a zip archive, not a ${kind} file (${type.mime}). Archives are not accepted.`,
    };
  return { ok: true, type };
}

/**
 * The first `SNIFF_BYTES` of an object versus its declared type. An OOXML or ODF file is also checked through its
 * zip central directory (`opts.object`: the whole stored object; without it `head` is taken to be the whole file).
 */
export async function sniffContent(
  head: Buffer,
  type: AllowedType,
  opts: { importFile?: boolean; object?: ObjectReader } = {},
): Promise<TypeCheck> {
  if (head.length === 0) return { ok: false, reason: 'The file is empty.' };
  const detected = await fileTypeFromBuffer(head);

  if (type.family === 'csv') {
    if (detected) {
      return {
        ok: false,
        reason: `The content is ${detected.mime}, not CSV text.`,
      };
    }
    // A file for the importer (M2-IMP-02) may also be UTF-16 (a byte order mark) or Windows-1252 (Excel on
    // Windows saves "CSV" in the system code page): decoded here for the markup check only, parsed later.
    const alt = opts.importFile ? decodeLegacyCsv(head) : null;
    if (alt === null && head.includes(0)) {
      return { ok: false, reason: 'The content is binary, not CSV text.' };
    }
    const text = alt ?? decodeUtf8Prefix(head);
    if (text === null) return { ok: false, reason: 'The CSV file is not valid UTF-8.' };
    const probe = text.startsWith(BOM) ? text.slice(1) : text;
    if (MARKUP.test(probe) || EMBEDDED_MARKUP.test(probe.slice(0, 8192))) {
      return { ok: false, reason: 'The content looks like markup (HTML/SVG), not CSV text.' };
    }
    return { ok: true, type };
  }

  if (!detected) {
    return {
      ok: false,
      reason: `The content could not be identified as ${type.mime}.`,
    };
  }
  if (!type.sniffed.includes(detected.mime)) {
    return {
      ok: false,
      reason: `The content is ${detected.mime}, which does not match the declared type ${type.mime}.`,
    };
  }
  if (type.family === 'ooxml' || type.family === 'odf')
    return checkOfficePackage(type, opts.object ?? bufferReader(head));
  return { ok: true, type };
}

/**
 * UTF-16 (byte order mark) or Windows-1252 text for the importer: the decoded prefix, or `null` when the
 * bytes are valid UTF-8 (the normal path) or are not text (control characters, NUL bytes).
 */
function decodeLegacyCsv(buf: Buffer): string | null {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buf.subarray(2, buf.length - (buf.length % 2)));
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(buf.subarray(2, buf.length - (buf.length % 2)));
  }
  if (buf.includes(0) || decodeUtf8Prefix(buf) !== null) return null;
  const text = new TextDecoder('windows-1252').decode(buf);
  // eslint-disable-next-line no-control-regex
  return /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text) ? null : text;
}

/** UTF-8 decode that tolerates a multi-byte sequence cut off at the end of the sampled prefix. */
function decodeUtf8Prefix(buf: Buffer): string | null {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (let trim = 0; trim <= 3 && trim < buf.length; trim++) {
    try {
      return decoder.decode(buf.subarray(0, buf.length - trim));
    } catch {
      // try again without the last (possibly incomplete) byte
    }
  }
  return null;
}
