import { fileURLToPath } from 'node:url';

/**
 * The fonts of our PDFs (invoices and credit notes, 0.8.1): Noto Sans (Latin, Greek, Cyrillic) and Noto Sans
 * Devanagari (Hindi), SIL Open Font License, embedded and subset by pdfkit. pdfkit shapes text with fontkit, whose
 * Indic shaper reorders the vowel signs and forms the conjuncts and the reph of Devanagari (checked against a browser's
 * HarfBuzz rendering, docs/engineering/translations.md). A pdfkit text run has one font and Noto Sans Devanagari has
 * no Latin letters, so a text is cut into runs by script and each run is written in its font.
 *
 * The files are `apps/api/assets/fonts` (a sibling of `src` and `dist`, shipped in the image by `files` of the
 * package.json). Arabic (right to left) is not supported yet: it needs Noto Sans Arabic and the bidi reordering of
 * the runs (fontkit joins the letters, nothing reorders them).
 */
export const FONT_DIR = fileURLToPath(new URL('../../assets/fonts/', import.meta.url));

export const PDF_FONTS = {
  latin: 'NotoSans-Regular.ttf',
  'latin-bold': 'NotoSans-Bold.ttf',
  deva: 'NotoSansDevanagari-Regular.ttf',
  'deva-bold': 'NotoSansDevanagari-Bold.ttf',
} as const;

export type Script = 'latin' | 'deva';

/** The minimal pdfkit surface used here (pdfkit's own typings vary between versions). */
interface Doc {
  x: number;
  y: number;
  page: { width: number; margins: { left: number; right: number } };
  registerFont(name: string, src: string): unknown;
  font(name: string): Doc;
  text(text: string, x?: number, y?: number, options?: Record<string, unknown>): Doc;
  text(text: string, options?: Record<string, unknown>): Doc;
  widthOfString(text: string): number;
  currentLineHeight(includeGap?: boolean): number;
}

/** Registers the four faces on a document (names: `latin`, `latin-bold`, `deva`, `deva-bold`). */
export function registerPdfFonts(doc: Doc): void {
  for (const [name, file] of Object.entries(PDF_FONTS)) doc.registerFont(name, FONT_DIR + file);
}

/** The script a document's language is written in: its base font for text with no letters (digits, dashes). */
export function scriptOfLanguage(language: string | null | undefined): Script {
  return (language ?? '').toLowerCase().startsWith('hi') ? 'deva' : 'latin';
}

/* eslint-disable no-misleading-character-class -- ranges of whole Unicode blocks, not combined characters */
const DEVANAGARI = /[\u0900-\u097F\uA8E0-\uA8FF\u1CD0-\u1CFF]/u;
/** Characters both fonts have (spaces, digits, punctuation, ₹, joiners): they stay in the run around them. */
const NEUTRAL =
  /[\s0-9!"#%'()*+,\-./:;<=>?[\\\]^_{|}~\u00A0\u2013\u2014\u2018\u2019\u201C\u201D\u20B9\u200C\u200D]/u;
/** What the two fonts can draw; anything else (another script, emoji) is printed as `?`, never as a box. */
const PRINTABLE =
  /[\x20-\x7E\u00A0-\u024F\u0300-\u036F\u0370-\u03FF\u0400-\u04FF\u1E00-\u1EFF\u2000-\u206F\u20A0-\u20CF\u2100-\u214F\u0900-\u097F\uA8E0-\uA8FF\u1CD0-\u1CFF]/u;
/* eslint-enable no-misleading-character-class */

/** The text with every character neither font has replaced by `?`. */
export function printable(text: string | null | undefined): string {
  return [...(text ?? '')].map((c) => (PRINTABLE.test(c) ? c : '?')).join('');
}

/** Cuts a text into runs of one script: `Bill to: राज्य 19` -> [latin "Bill to: ", deva "राज्य 19"]. */
export function scriptRuns(
  text: string,
  base: Script = 'latin',
): { script: Script; text: string }[] {
  const runs: { script: Script; text: string }[] = [];
  let pending = '';
  for (const char of printable(text)) {
    const last = runs[runs.length - 1];
    if (NEUTRAL.test(char)) {
      if (last) last.text += char;
      else pending += char;
      continue;
    }
    const script: Script = DEVANAGARI.test(char) ? 'deva' : 'latin';
    if (last?.script === script) last.text += char;
    else {
      runs.push({ script, text: pending + char });
      pending = '';
    }
  }
  if (pending) runs.push({ script: base, text: pending });
  return runs;
}

export interface WriteOptions {
  bold?: boolean;
  width?: number;
  align?: 'left' | 'right';
  x?: number;
  y?: number;
}

/**
 * How far below the top of a line the Latin font puts its baseline, in points at the current size. Every run is drawn
 * on that baseline (`baseline: 'alphabetic'`), so Devanagari and Latin runs of a line stand on the same line (with
 * pdfkit's default top alignment each font would use its own ascender and the runs would sit at different heights).
 * pdfkit has no public accessor for the font's ascender and size: its long-standing `_font` and `_fontSize` fields.
 */
function baselineOffset(doc: Doc, bold: boolean): number {
  doc.font(bold ? 'latin-bold' : 'latin');
  const inner = doc as unknown as { _font?: { ascender?: number }; _fontSize?: number };
  return ((inner._font?.ascender ?? 1069) / 1000) * (inner._fontSize ?? 12);
}

/**
 * Writes a text (any mix of Latin and Devanagari) like `doc.text`: one run in its font, or several runs in a row, all
 * on the Latin font's baseline. A right-aligned mixed line is placed run by run from its measured width.
 */
export function writeText(doc: Doc, text: string, base: Script, options: WriteOptions = {}): void {
  const { bold = false, x, y, ...rest } = options;
  const face = (script: Script) => (bold ? `${script}-bold` : script);
  const runs = scriptRuns(text, base);
  if (runs.length === 0) return;
  const drop = baselineOffset(doc, bold);
  const top = y ?? doc.y;
  if (rest.align === 'right' && runs.length > 1) {
    const left = x ?? doc.page.margins.left;
    const width = rest.width ?? doc.page.width - doc.page.margins.right - left;
    const widths = runs.map((r) => doc.font(face(r.script)).widthOfString(r.text));
    const total = widths.reduce((a, b) => a + b, 0);
    if (total <= width) {
      let at = left + width - total;
      let height = 0;
      runs.forEach((r, i) => {
        doc
          .font(face(r.script))
          .text(r.text, at, top + drop, { lineBreak: false, baseline: 'alphabetic' });
        height = Math.max(height, doc.currentLineHeight(true));
        at += widths[i]!;
      });
      doc.x = doc.page.margins.left;
      doc.y = top + height;
      return;
    }
  }
  // flowing text: shift the cursor to the baseline, write, shift back (the line advance is pdfkit's own)
  doc.y = top + drop;
  runs.forEach((r, i) => {
    const opts = {
      ...rest,
      ...(runs.length > 1 ? { align: 'left', continued: i < runs.length - 1 } : {}),
      baseline: 'alphabetic',
    };
    doc.font(face(r.script));
    if (i === 0 && x !== undefined) doc.text(r.text, x, top + drop, opts);
    else doc.text(r.text, opts);
  });
  doc.y -= drop;
}
