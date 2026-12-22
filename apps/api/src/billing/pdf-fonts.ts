import { fileURLToPath } from 'node:url';
import * as bidiJs from 'bidi-js';
import type { Bidi } from 'bidi-js';

/**
 * bidi-js is CommonJS whose `module.exports` is the factory: the namespace's `default` in Node and vitest (its typings
 * declare an ES default export, which TypeScript's CommonJS interop types as the module itself).
 */
const bidiFactory = bidiJs.default as unknown as () => Bidi;

/**
 * The fonts of our PDFs (invoices and credit notes, 0.8.1): Noto Sans (Latin, Greek, Cyrillic), Noto Sans
 * Devanagari (Hindi), Noto Sans Arabic (Arabic) and Noto Sans Bengali (Bengali, ED-106), SIL Open Font License,
 * embedded and subset by pdfkit. pdfkit shapes text with fontkit, whose Indic shaper reorders the vowel signs and forms
 * the conjuncts and the reph of Devanagari and Bengali and whose Arabic shaper joins the letters (all checked against
 * a browser's HarfBuzz rendering, docs/engineering/translations.md). A pdfkit text run has one font and none of the
 * Devanagari, Arabic and Bengali fonts has Latin letters, so a text is cut into runs by script and each run is written
 * in its font.
 *
 * Right to left (Arabic): nothing in pdfkit reorders a line, so a text with Arabic letters, and every text of a
 * right-to-left document, goes through the Unicode bidi algorithm (`bidi-js`): the embedding levels of the whole
 * text, then per line the runs in visual order, each placed by hand at its measured x. fontkit reverses the glyphs of
 * a string it detects as Arabic script, so such a run is handed over in logical order and every other right-to-left
 * run (spaces, brackets, Latin punctuation between Arabic words) is reversed and mirrored here.
 *
 * The files are `apps/api/assets/fonts` (a sibling of `src` and `dist`, shipped in the image by `files` of the
 * package.json).
 */
export const FONT_DIR = fileURLToPath(new URL('../../assets/fonts/', import.meta.url));

export const PDF_FONTS = {
  latin: 'NotoSans-Regular.ttf',
  'latin-bold': 'NotoSans-Bold.ttf',
  deva: 'NotoSansDevanagari-Regular.ttf',
  'deva-bold': 'NotoSansDevanagari-Bold.ttf',
  arab: 'NotoSansArabic-Regular.ttf',
  'arab-bold': 'NotoSansArabic-Bold.ttf',
  beng: 'NotoSansBengali-Regular.ttf',
  'beng-bold': 'NotoSansBengali-Bold.ttf',
} as const;

export type Script = 'latin' | 'deva' | 'arab' | 'beng';
export type Direction = 'ltr' | 'rtl';

/** The minimal pdfkit surface used here (pdfkit's own typings vary between versions). */
interface Doc {
  x: number;
  y: number;
  page: { width: number; margins: { left: number; right: number } };
  registerFont(name: string, src: string): unknown;
  font(name: string): Doc;
  text(text: string, x?: number, y?: number, options?: Record<string, unknown>): Doc;
  text(text: string, options?: Record<string, unknown>): Doc;
  widthOfString(text: string, options?: Record<string, unknown>): number;
  currentLineHeight(includeGap?: boolean): number;
}

/**
 * Registers the eight faces on a document (names: `latin`, `latin-bold`, `deva`, `deva-bold`, `arab`, `arab-bold`,
 * `beng`, `beng-bold`).
 */
export function registerPdfFonts(doc: Doc): void {
  for (const [name, file] of Object.entries(PDF_FONTS)) doc.registerFont(name, FONT_DIR + file);
}

/**
 * The script a document's language is written in: its base font for text with no letters (digits, dashes). Arabic
 * keeps the Latin font for those: Noto Sans Arabic has the digits but not ₹, brackets, % or /. Bengali (ED-106) is
 * `beng`, but Noto Sans Bengali has no Latin digits and little punctuation, so a text without letters that has any
 * character outside {@link NEUTRAL_IN_BENGALI} (an amount, a date, a number) is still written in Noto Sans.
 */
export function scriptOfLanguage(language: string | null | undefined): Script {
  const code = (language ?? '').toLowerCase();
  if (code.startsWith('hi')) return 'deva';
  if (code.startsWith('bn')) return 'beng';
  return 'latin';
}

/* eslint-disable no-misleading-character-class -- ranges of whole Unicode blocks, not combined characters */
const DEVANAGARI = /[\u0900-\u097F\uA8E0-\uA8FF\u1CD0-\u1CFF]/u;
/** Arabic, Arabic Supplement, Arabic Extended-A, Arabic Presentation Forms-A and -B. */
const ARABIC = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/u;
/** The Bengali block (Bengali and Assamese letters, vowel signs, the hasanta, the Bengali digits). */
const BENGALI = /[\u0980-\u09FF]/u;
/** The danda and double danda (U+0964, U+0965, in the Devanagari block) end a Bengali sentence too: Noto Sans Bengali has them. */
const DANDA = /[\u0964\u0965]/u;
/**
 * Characters Noto Sans and Noto Sans Devanagari both have (spaces, digits, punctuation, ₹, joiners): they stay in the
 * run around them (in an Arabic run only those of {@link NEUTRAL_IN_ARABIC}).
 */
const NEUTRAL =
  /[\s0-9!"#%'()*+,\-./:;<=>?[\\\]^_{|}~\u00A0\u2013\u2014\u2018\u2019\u201C\u201D\u20B9\u200C\u200D]/u;
/** The neutral characters Noto Sans Arabic has; any other one next to Arabic is written in the Latin font. */
const NEUTRAL_IN_ARABIC = /[ 0-9!,\-.:\u00A0\u200C\u200D]/u;
/**
 * The neutral characters Noto Sans Bengali has (no Latin digits, no comma, colon, dash, slash, % or brackets): any
 * other one next to Bengali is written in the Latin font, like those next to Arabic.
 */
const NEUTRAL_IN_BENGALI = /[ !?[\]{}\u00A0\u2018\u2019\u201C\u201D\u20B9\u200C\u200D]/u;
/** The scripts whose font has only some of the {@link NEUTRAL} characters: those it has. */
const LIMITED_NEUTRALS: Partial<Record<Script, RegExp>> = {
  arab: NEUTRAL_IN_ARABIC,
  beng: NEUTRAL_IN_BENGALI,
};
/** Whether every character of `text` can stay in a run of `script` (always, for a script with every neutral). */
function fitsScript(text: string, script: Script): boolean {
  const limited = LIMITED_NEUTRALS[script];
  return !limited || [...text].every((c) => limited.test(c));
}
/** What the fonts can draw; anything else (another script, emoji) is printed as `?`, never as a box. */
const PRINTABLE =
  /[\x20-\x7E\u00A0-\u024F\u0300-\u036F\u0370-\u03FF\u0400-\u04FF\u1E00-\u1EFF\u2000-\u206F\u20A0-\u20CF\u2100-\u214F\u0900-\u097F\uA8E0-\uA8FF\u1CD0-\u1CFF\u0980-\u09FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/u;
/* eslint-enable no-misleading-character-class */
/** A string fontkit shapes right to left (it detects the script from the first letter of a script): it reverses it. */
const FONTKIT_RTL = /\p{Script=Arabic}/u;

/**
 * The text of a run as fontkit is given it. Bengali: the nukta letters য়, ড়, ঢ় typed as a letter and a nukta (U+09AF,
 * U+09A1, U+09A2 + U+09BC, the normalised form) become the single characters U+09DF, U+09DC, U+09DD. fontkit 2.0.4
 * shapes both, but once a font object has shaped the single character it leaves a following vowel sign of the
 * two-character form unordered, with a dotted circle (`হয়েছে`, found for ED-106); with only one form it never does.
 * Every other run is unchanged.
 */
export function fontkitText(script: Script, text: string): string {
  if (script !== 'beng') return text;
  return text
    .replace(/\u09AF\u09BC/g, '\u09DF')
    .replace(/\u09A1\u09BC/g, '\u09DC')
    .replace(/\u09A2\u09BC/g, '\u09DD');
}

/** The text with every character no font has replaced by `?`. */
export function printable(text: string | null | undefined): string {
  return [...(text ?? '')].map((c) => (PRINTABLE.test(c) ? c : '?')).join('');
}

/**
 * Cuts a text into runs of one script: `Bill to: राज्य 19` -> [latin "Bill to: ", deva "राज्य 19"]; a neutral character
 * the font of an Arabic or Bengali run lacks goes into a Latin run (`চালান INV-12` -> [beng "চালান ", latin "INV-12"]).
 */
export function scriptRuns(
  text: string,
  base: Script = 'latin',
): { script: Script; text: string }[] {
  const runs: { script: Script; text: string }[] = [];
  let pending = '';
  for (const char of printable(text)) {
    const last = runs[runs.length - 1];
    if (NEUTRAL.test(char)) {
      if (!last) pending += char;
      else if (fitsScript(char, last.script)) last.text += char;
      else runs.push({ script: 'latin', text: char });
      continue;
    }
    if (last?.script === 'beng' && DANDA.test(char)) {
      last.text += char;
      continue;
    }
    const script: Script = DEVANAGARI.test(char)
      ? 'deva'
      : ARABIC.test(char)
        ? 'arab'
        : BENGALI.test(char)
          ? 'beng'
          : 'latin';
    if (last?.script === script) last.text += char;
    else {
      if (pending && !fitsScript(pending, script)) {
        runs.push({ script: 'latin', text: pending });
        pending = '';
      }
      runs.push({ script, text: pending + char });
      pending = '';
    }
  }
  if (pending) runs.push({ script: fitsScript(pending, base) ? base : 'latin', text: pending });
  return runs;
}

let bidi: ReturnType<typeof bidiFactory> | undefined;

/**
 * The paragraph direction of one line of a document written in `direction`: a line without any right-to-left letter
 * (an English address, "1 Park Street, Kolkata 700016") keeps its own left-to-right order in a right-to-left
 * document, still aligned to the right; otherwise "Park Street, Kolkata 700016 1" (0.8.2, the first Arabic invoice).
 */
export function paragraphDirection(text: string, direction: Direction): Direction {
  return direction === 'rtl' && !/[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(text)
    ? 'ltr'
    : direction;
}

/** The bidi embedding level of every UTF-16 unit of a (printable) text whose paragraph direction is `direction`. */
export function bidiLevels(text: string, direction: Direction): Uint8Array {
  bidi ??= bidiFactory();
  return bidi.getEmbeddingLevels(text, direction).levels;
}

/** A run of one script and one bidi level; `text` is in logical (typed) order, `rtl` if it reads right to left. */
export interface VisualRun {
  script: Script;
  text: string;
  rtl: boolean;
}

/**
 * The runs of `text.slice(start, end)` (one line of a paragraph whose levels are `levels`) in visual order, left to
 * right: the line is cut where the level changes, each level run into script runs, and the runs are reordered by rule
 * L2 of the bidi algorithm (from the highest level down to the lowest odd one, every sequence at that level or above
 * is reversed). Digits keep their left-to-right order inside Arabic: they are at an even level.
 */
export function visualRuns(
  text: string,
  levels: Uint8Array,
  base: Script = 'latin',
  start = 0,
  end = text.length,
): VisualRun[] {
  const pieces: { run: VisualRun; level: number }[] = [];
  let i = start;
  while (i < end) {
    let j = i + 1;
    while (j < end && levels[j] === levels[i]) j++;
    const level = levels[i]!;
    for (const r of scriptRuns(text.slice(i, j), base))
      pieces.push({ run: { ...r, rtl: level % 2 === 1 }, level });
    i = j;
  }
  const top = Math.max(0, ...pieces.map((p) => p.level));
  const lowestOdd = Math.min(...pieces.map((p) => p.level).filter((l) => l % 2 === 1), top + 1);
  for (let level = top; level >= lowestOdd; level--) {
    for (let a = 0; a < pieces.length; a++) {
      if (pieces[a]!.level < level) continue;
      let b = a;
      while (b + 1 < pieces.length && pieces[b + 1]!.level >= level) b++;
      const reversed = pieces.slice(a, b + 1).reverse();
      pieces.splice(a, reversed.length, ...reversed);
      a = b;
    }
  }
  return pieces.map((p) => p.run);
}

/**
 * The string to hand to pdfkit for a run so that its glyphs come out in visual order. fontkit reverses a string it
 * shapes as Arabic (and applies the font's own mirroring), so that one is given in logical order (an even-level one,
 * Arabic-Indic digits, pre-reversed); any other right-to-left run is reversed and its brackets mirrored here.
 */
export function pdfString(run: VisualRun): string {
  const units = [...run.text];
  if (FONTKIT_RTL.test(run.text)) return run.rtl ? run.text : units.reverse().join('');
  if (!run.rtl) return run.text;
  bidi ??= bidiFactory();
  const b = bidi;
  return units
    .reverse()
    .map((c) => b.getMirroredCharacter(c) ?? c)
    .join('');
}

export interface WriteOptions {
  bold?: boolean;
  width?: number;
  align?: 'left' | 'right';
  x?: number;
  y?: number;
  /** The paragraph direction (the document's); `rtl` lays every text out right to left, aligned right by default. */
  direction?: Direction;
}

/**
 * How far below the top of a line the Latin font puts its baseline, in points at the current size. Every run is drawn
 * on that baseline (`baseline: 'alphabetic'`), so Devanagari, Arabic and Latin runs of a line stand on the same line
 * (with pdfkit's default top alignment each font would use its own ascender and the runs would sit at different
 * heights). pdfkit has no public accessor for the font's ascender and size: its long-standing `_font` and `_fontSize`
 * fields.
 */
function baselineOffset(doc: Doc, bold: boolean): number {
  doc.font(bold ? 'latin-bold' : 'latin');
  const inner = doc as unknown as { _font?: { ascender?: number }; _fontSize?: number };
  return ((inner._font?.ascender ?? 1069) / 1000) * (inner._fontSize ?? 12);
}

/**
 * Writes a text (any mix of Latin, Devanagari and Arabic) like `doc.text`: one run in its font, or several runs in a
 * row, all on the Latin font's baseline. A right-aligned mixed line is placed run by run from its measured width. A
 * text with Arabic letters, or any text of a right-to-left document, is laid out by {@link writeBidi}.
 */
export function writeText(doc: Doc, text: string, base: Script, options: WriteOptions = {}): void {
  const { bold = false, x, y, direction = 'ltr', ...rest } = options;
  if (direction === 'rtl' || ARABIC.test(text)) {
    writeBidi(doc, printable(text), base, { ...options, bold, direction });
    return;
  }
  const face = (script: Script) => (bold ? `${script}-bold` : script);
  const runs = scriptRuns(text, base).map((r) => ({ ...r, text: fontkitText(r.script, r.text) }));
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

/**
 * The bidi layout: the levels of the whole text, then lines broken at spaces in logical order to fit the width, then
 * each line's runs in visual order placed one after the other from the left or right edge (right by default in a
 * right-to-left paragraph).
 */
function writeBidi(
  doc: Doc,
  text: string,
  base: Script,
  options: WriteOptions & { bold: boolean; direction: Direction },
): void {
  const { bold, x, y, direction } = options;
  const face = (script: Script) => (bold ? `${script}-bold` : script);
  const align = options.align ?? (direction === 'rtl' ? 'right' : 'left');
  const left = x ?? doc.page.margins.left;
  const width = options.width ?? doc.page.width - doc.page.margins.right - left;
  // `features` (even empty: the font's defaults) makes pdfkit shape a run as one string; without it pdfkit lays out
  // word by word and puts the words of an Arabic run back in logical order, left to right
  const shaping = { features: [] };
  const measure = (from: number, to: number) =>
    scriptRuns(text.slice(from, to), base).reduce(
      (sum, r) =>
        sum + doc.font(face(r.script)).widthOfString(fontkitText(r.script, r.text), shaping),
      0,
    );
  // lines: [start, end) in logical order, without the spaces they were broken at
  const lines: Array<[number, number]> = [];
  const words = [...text.matchAll(/\S+/g)].map((m) => [m.index, m.index + m[0].length] as const);
  let lineStart = -1;
  let lineEnd = -1;
  for (const [s, e] of words) {
    if (lineStart < 0) [lineStart, lineEnd] = [s, e];
    else if (measure(lineStart, e) <= width) lineEnd = e;
    else {
      lines.push([lineStart, lineEnd]);
      [lineStart, lineEnd] = [s, e];
    }
  }
  if (lineStart >= 0) lines.push([lineStart, lineEnd]);
  if (lines.length === 0) return;
  const levels = bidiLevels(text, paragraphDirection(text, direction));
  const drop = baselineOffset(doc, bold);
  let top = y ?? doc.y;
  // a line advances by the tallest font on it; in a right-to-left document at least by the Arabic font's, so a line of
  // Latin text only (an e-mail address) keeps the spacing of the lines around it
  const heightFace = (faces: string[]) => (direction === 'rtl' ? [...faces, face('arab')] : faces);
  for (const [s, e] of lines) {
    const runs = visualRuns(text, levels, base, s, e).map((r) => ({
      face: face(r.script),
      text: fontkitText(r.script, pdfString(r)),
    }));
    const heightFaces = heightFace(runs.map((r) => r.face));
    const widths = runs.map((r) => doc.font(r.face).widthOfString(r.text, shaping));
    const total = widths.reduce((a, b) => a + b, 0);
    let at = align === 'right' ? left + width - total : left;
    runs.forEach((r, i) => {
      doc
        .font(r.face)
        .text(r.text, at, top + drop, { ...shaping, lineBreak: false, baseline: 'alphabetic' });
      at += widths[i]!;
    });
    top += Math.max(...heightFaces.map((f) => doc.font(f).currentLineHeight(true)));
  }
  doc.x = doc.page.margins.left;
  doc.y = top;
}
