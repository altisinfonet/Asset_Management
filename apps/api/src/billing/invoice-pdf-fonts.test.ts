import { inflateSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import PDFDocument from 'pdfkit';
import { en, INVOICE_CATALOGUES, type InvoiceCatalogue } from './invoice-texts.js';
import { renderInvoicePdf, type InvoiceRow } from './invoices.js';
import {
  bidiLevels,
  fontkitText,
  paragraphDirection,
  pdfString,
  printable,
  registerPdfFonts,
  scriptOfLanguage,
  scriptRuns,
  visualRuns,
} from './pdf-fonts.js';

/**
 * 0.8.1: invoices and credit notes embed Noto Sans and Noto Sans Devanagari, so a Hindi invoice prints its text (not
 * boxes or `?`). The Hindi texts here are a test fixture; the product's Hindi catalogue is `locales/hi.json`.
 */
const HI: InvoiceCatalogue = {
  'title.invoice': 'कर बीजक',
  'title.credit': 'क्रेडिट नोट',
  'meta.invoice': 'कर बीजक {number}',
  'meta.credit': 'क्रेडिट नोट {number}',
  original: 'प्राप्तकर्ता के लिए मूल प्रति',
  gstin: 'GSTIN: {gstin}',
  'gstin.unset': 'सेट नहीं',
  'gstin.unregistered': 'अपंजीकृत',
  cin: 'CIN: {cin}',
  state: 'राज्य: {name} ({code})',
  country: 'देश: {country}',
  'number.invoice': 'बीजक संख्या: {number}',
  'number.credit': 'क्रेडिट नोट संख्या: {number}',
  issued: 'जारी करने की तारीख: {day}',
  'place-of-supply': 'आपूर्ति का स्थान: {place}',
  'reverse-charge': 'रिवर्स चार्ज: नहीं',
  'bill-to': 'बिल प्राप्तकर्ता',
  line: '{description}  (SAC {sac})',
  cgst: 'CGST @ {rate}%',
  sgst: 'SGST @ {rate}%',
  igst: 'IGST @ {rate}%',
  'igst.export': 'IGST @ 0% (LUT के अंतर्गत सेवाओं का निर्यात, IGST के भुगतान के बिना)',
  'igst.export-paid': 'IGST @ {rate}% (IGST के भुगतान के साथ सेवाओं का निर्यात)',
  'total.invoice': 'कुल',
  'total.credit': 'कुल जमा राशि',
  'foreign-tax': 'ग्राहक के देश का कर, Stripe Tax द्वारा गणना और संग्रहित: {label}',
  'total.charged': 'कुल शुल्क',
  'note.invoice': 'ऑनलाइन भुगतान किया गया। यह कंप्यूटर द्वारा बनाया गया बीजक है।',
  'note.credit': 'मूल बीजक के भुगतान की वापसी के लिए जारी किया गया।',
  for: '{supplier} के लिए',
  signatory: 'अधिकृत हस्ताक्षरकर्ता',
};

function invoice(over: Partial<InvoiceRow> = {}): InvoiceRow {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    kind: 'invoice',
    number: 'AT/2026-27/000042',
    financial_year: '2026-27',
    sequence: 42,
    tenant_id: null,
    signup_id: null,
    subscription_id: null,
    payment_id: '00000000-0000-4000-8000-000000000002',
    original_invoice_id: null,
    issued_on: new Date('2026-12-15T00:00:00Z'),
    supplier: {
      legal_name: 'Example Software Pvt Ltd',
      address: '1 Park Street, Kolkata 700016',
      gstin: '19ABCDE1234F1Z5',
      state_code: '19',
    },
    customer: {
      legal_name: 'सरस्वती विद्या मंदिर',
      address_line1: '12 MG Road',
      address_line2: null,
      city: 'Kolkata',
      postal_code: '700001',
      state_code: '19',
      country: 'IN',
      gstin: null,
      email: 'office@example.org',
    },
    place_of_supply: 'West Bengal (19)',
    supply_type: 'intra_state',
    sac: '998314',
    description: 'Axemtra Starter, monthly',
    period_start: null,
    period_end: null,
    currency: 'INR',
    amount_taxable: 349900,
    cgst: 31491,
    sgst: 31491,
    igst: 0,
    amount_total: 412882,
    tax_rate_bp: 1800,
    foreign_tax_amount: null,
    foreign_tax_label: null,
    pdf_key: null,
    emailed_at: null,
    created_at: new Date('2026-12-15T00:00:00Z'),
    ...over,
  };
}

/** The base font names of a PDF (`/BaseFont /ABCDEF+NotoSansDevanagari-Bold`), from its (deflated) objects. */
function baseFonts(pdf: Buffer): string[] {
  const raw = pdf.toString('latin1');
  const parts = [raw];
  for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    try {
      parts.push(inflateSync(Buffer.from(m[1]!, 'latin1')).toString('latin1'));
    } catch {
      // not deflated
    }
  }
  const names = new Set<string>();
  for (const part of parts)
    for (const m of part.matchAll(/\/BaseFont\s*\/([A-Z]{6}\+)?([\w-]+)/g)) names.add(m[2]!);
  return [...names].sort();
}

/** The page's text as pdf.js extracts it (the ToUnicode maps of the embedded fonts). */
async function pageText(pdf: Buffer): Promise<string> {
  const doc = await getDocument({ data: new Uint8Array(pdf), verbosity: 0 }).promise;
  const page = await doc.getPage(1);
  const content = await page.getTextContent();
  return content.items.map((i) => ('str' in i ? i.str : '')).join(' ');
}

describe('invoice PDF fonts (0.8.1)', () => {
  let saved: InvoiceCatalogue | undefined;
  beforeAll(() => {
    saved = INVOICE_CATALOGUES.hi;
    INVOICE_CATALOGUES.hi = HI;
  });
  afterAll(() => {
    if (saved) INVOICE_CATALOGUES.hi = saved;
    else delete INVOICE_CATALOGUES.hi;
  });

  it('the fixture has every text of the English catalogue', () => {
    expect(Object.keys(HI).sort()).toEqual(Object.keys(en).sort());
  });

  it('a Hindi invoice embeds Noto Sans Devanagari and Noto Sans, and its text is Devanagari, not boxes', async () => {
    const pdf = await renderInvoicePdf(invoice(), { language: 'hi', locale: 'hi-IN' });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const fonts = baseFonts(pdf);
    expect(fonts).toEqual(
      expect.arrayContaining([
        'NotoSansDevanagari-Bold',
        'NotoSansDevanagari-Regular',
        'NotoSans-Regular',
      ]),
    );
    // no standard (Latin-1 only) font any more
    expect(fonts.some((f) => f.startsWith('Helvetica'))).toBe(false);
    const text = await pageText(pdf);
    // the text layer is in glyph order: words without a left vowel sign (ि) or a reph (र्) extract exactly (copying
    // text out of the PDF reorders those; the printed page is right: docs/engineering/translations.md)
    for (const word of [
      'कुल',
      'राज्य',
      'बीजक संख्या',
      'नहीं',
      'सरस्वती',
      'Example Software Pvt Ltd',
      'INR',
      '4,128.82',
    ]) {
      expect(text).toContain(word);
    }
    expect(text).not.toContain('?');
  });

  it('an English invoice uses Noto Sans only and prints a Devanagari customer name as text', async () => {
    const pdf = await renderInvoicePdf(invoice(), { language: 'en', locale: 'en-IN' });
    const fonts = baseFonts(pdf);
    expect(fonts).toContain('NotoSans-Bold');
    expect(fonts).toContain('NotoSansDevanagari-Regular');
    const text = await pageText(pdf);
    expect(text).toContain('TAX INVOICE');
    expect(text).toContain('Total');
    expect(text).not.toContain('?');
  });

  it('prints our CIN after the GSTIN, and no line on a document without one', async () => {
    const supplier = { ...invoice().supplier, cin: 'U72300WB2013PTC194891' };
    const english = { language: 'en', locale: 'en-IN' } as const;
    const text = await pageText(await renderInvoicePdf(invoice({ supplier }), english));
    expect(text).toMatch(/GSTIN: 19ABCDE1234F1Z5\s+CIN: U72300WB2013PTC194891/);
    for (const cin of [undefined, null]) {
      const without = invoice({ supplier: { ...invoice().supplier, cin } });
      expect(await pageText(await renderInvoicePdf(without, english))).not.toContain('CIN:');
    }
  });

  it('a credit note in German keeps its umlauts (no ? for non-ASCII)', async () => {
    const pdf = await renderInvoicePdf(
      invoice({
        kind: 'credit_note',
        customer: { ...invoice().customer, legal_name: 'Grundschule Müllerstraße' },
      }),
      { language: 'de', locale: 'de-DE' },
    );
    expect(await pageText(pdf)).toContain('Grundschule Müllerstraße');
  });
});

describe('script runs', () => {
  it('cuts a mixed text by script; spaces, digits and punctuation stay with their run', () => {
    expect(scriptRuns('बीजक संख्या: AT/2026-27/42')).toEqual([
      { script: 'deva', text: 'बीजक संख्या: ' },
      { script: 'latin', text: 'AT/2026-27/42' },
    ]);
    expect(scriptRuns('(19)', 'deva')).toEqual([{ script: 'deva', text: '(19)' }]);
    expect(scriptRuns('Total')).toEqual([{ script: 'latin', text: 'Total' }]);
  });

  it('prints a character neither font has as ?', () => {
    expect(printable('学校 Café ₹')).toBe('?? Café ₹');
  });

  it('chooses the base script by language', () => {
    expect(scriptOfLanguage('hi')).toBe('deva');
    expect(scriptOfLanguage('de')).toBe('latin');
    expect(scriptOfLanguage(null)).toBe('latin');
  });
});

/** The page's text items with their x (points from the left edge). */
async function pageItems(pdf: Buffer): Promise<Array<{ str: string; x: number }>> {
  const doc = await getDocument({ data: new Uint8Array(pdf), verbosity: 0 }).promise;
  const content = await (await doc.getPage(1)).getTextContent();
  return content.items.flatMap((i) =>
    'str' in i && i.str.trim() ? [{ str: i.str, x: i.transform[4] as number }] : [],
  );
}

describe('Arabic, right to left (step 3)', () => {
  // 0.8.2: the real Arabic catalogue (locales/ar.json), registered in INVOICE_CATALOGUES
  it('has the Arabic texts registered', () => {
    expect(INVOICE_CATALOGUES.ar?.['title.invoice']).toBe('فاتورة ضريبية');
    expect(INVOICE_CATALOGUES.ar?.cgst).toContain('٪');
  });

  it('writes Arabic runs in Noto Sans Arabic; neutrals it lacks (brackets, ₹) stay in Noto Sans', () => {
    expect(scriptRuns('رقم الفاتورة: AT/42')).toEqual([
      { script: 'arab', text: 'رقم الفاتورة: ' },
      { script: 'latin', text: 'AT/42' },
    ]);
    expect(scriptRuns('مبنى (ب) ₹')).toEqual([
      { script: 'arab', text: 'مبنى ' },
      { script: 'latin', text: '(' },
      { script: 'arab', text: 'ب' },
      { script: 'latin', text: ') ₹' },
    ]);
    expect(printable('مدرسة ﻻ 学')).toBe('مدرسة ﻻ ?');
  });

  it('a line without Arabic letters keeps its own order in a right-to-left document (0.8.2)', () => {
    const address = '1 Park Street, Kolkata 700016';
    expect(paragraphDirection(address, 'rtl')).toBe('ltr');
    expect(paragraphDirection('شارع الملك فهد 12', 'rtl')).toBe('rtl');
    expect(paragraphDirection(address, 'ltr')).toBe('ltr');
    const runs = visualRuns(address, bidiLevels(address, paragraphDirection(address, 'rtl')));
    expect(runs.map((r) => r.text).join('')).toBe(address);
  });

  it('orders a mixed right-to-left line visually: numbers, codes and amounts stay left to right', () => {
    const text = 'المبلغ: ₹3,499.00 (AT/2026-27/42)';
    const runs = visualRuns(text, bidiLevels(text, 'rtl'));
    expect(runs).toEqual([
      { script: 'latin', text: ')', rtl: true },
      { script: 'latin', text: 'AT/2026-27/42', rtl: false },
      { script: 'latin', text: ' (', rtl: true },
      { script: 'latin', text: '3,499.00', rtl: false },
      { script: 'latin', text: '₹', rtl: true },
      { script: 'arab', text: 'المبلغ: ', rtl: true },
    ]);
    // what pdfkit is given: brackets mirrored and reversed here; the Arabic run in logical order (fontkit reverses it)
    expect(runs.map(pdfString)).toEqual(['(', 'AT/2026-27/42', ') ', '3,499.00', '₹', 'المبلغ: ']);
  });

  it('orders Arabic inside a left-to-right line (an English invoice for an Arabic name)', () => {
    const text = 'Bill to مدرسة النور 12';
    expect(visualRuns(text, bidiLevels(text, 'ltr'))).toEqual([
      { script: 'latin', text: 'Bill to ', rtl: false },
      { script: 'latin', text: '12', rtl: false },
      { script: 'arab', text: 'مدرسة النور ', rtl: true },
    ]);
    // Arabic-Indic digits are Arabic script at an even level: pre-reversed, so fontkit's reversal restores them
    expect(pdfString({ script: 'arab', text: '١٢٣', rtl: false })).toBe('٣٢١');
  });

  it('an Arabic invoice embeds Noto Sans Arabic and mirrors the page', async () => {
    const pdf = await renderInvoicePdf(
      invoice({
        customer: {
          ...invoice().customer,
          legal_name: 'مدرسة النور الدولية',
          address_line1: 'شارع الملك فهد 12، مبنى (ب)',
        },
      }),
      { language: 'ar', locale: 'en-IN' },
    );
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(baseFonts(pdf)).toEqual(
      expect.arrayContaining(['NotoSansArabic-Bold', 'NotoSansArabic-Regular', 'NotoSans-Regular']),
    );
    const items = await pageItems(pdf);
    const text = items.map((i) => i.str).join(' ');
    for (const word of ['AT/2026-27/000042', 'INR 4,128.82', 'INR 3,499.00', '19ABCDE1234F1Z5']) {
      expect(text).toContain(word);
    }
    expect(text).not.toContain('?');
    const at = (needle: string) => items.find((i) => i.str.includes(needle))!.x;
    // amounts in the left column, the invoice number and the GSTIN on the right half
    expect(at('INR 4,128.82')).toBeCloseTo(50, 0);
    expect(at('INR 3,499.00')).toBeCloseTo(50, 0);
    expect(at('AT/2026-27/000042')).toBeGreaterThan(300);
    expect(at('19ABCDE1234F1Z5')).toBeGreaterThan(300);
  });

  it('an English invoice keeps its layout and prints an Arabic customer name in Noto Sans Arabic', async () => {
    const pdf = await renderInvoicePdf(
      invoice({ customer: { ...invoice().customer, legal_name: 'مدرسة النور 12' } }),
      { language: 'en', locale: 'en-IN' },
    );
    expect(baseFonts(pdf)).toContain('NotoSansArabic-Regular');
    const items = await pageItems(pdf);
    expect(items.find((i) => i.str.includes('INR 4,128.82'))!.x).toBeGreaterThan(400);
    expect(items.map((i) => i.str).join(' ')).not.toContain('?');
  });
});

/** The fontkit font pdfkit uses for a registered face (pdfkit's long-standing `_font.font` field). */
function fontkitFace(face: string): {
  hasGlyphForCodePoint(cp: number): boolean;
  layout(text: string): { glyphs: Array<{ id: number; name: string }> };
} {
  const doc = new PDFDocument({ autoFirstPage: false });
  registerPdfFonts(doc);
  doc.font(face);
  return (doc as unknown as { _font: { font: ReturnType<typeof fontkitFace> } })._font.font;
}

describe('Bengali (ED-106)', () => {
  const BN = INVOICE_CATALOGUES.bn!;

  it('has the Bengali texts registered, every key of the English catalogue', () => {
    expect(Object.keys(BN).sort()).toEqual(Object.keys(en).sort());
    expect(BN['title.invoice']).toBe('ট্যাক্স ইনভয়েস');
  });

  it('cuts Bengali into beng runs; digits and punctuation Noto Sans Bengali lacks go to Latin runs', () => {
    expect(scriptRuns('চালান INV-12 ক্ষ')).toEqual([
      { script: 'beng', text: 'চালান ' },
      { script: 'latin', text: 'INV-12 ' },
      { script: 'beng', text: 'ক্ষ' },
    ]);
    expect(scriptRuns('ইনভয়েস নম্বর: AT/2026-27/42')).toEqual([
      { script: 'beng', text: 'ইনভয়েস নম্বর' },
      { script: 'latin', text: ': AT/2026-27/42' },
    ]);
    // the danda (U+0964, Devanagari block) ends a Bengali sentence in the Bengali font
    expect(scriptRuns('এটি কম্পিউটারে তৈরি ইনভয়েস।')).toEqual([
      { script: 'beng', text: 'এটি কম্পিউটারে তৈরি ইনভয়েস।' },
    ]);
    expect(printable('বাংলা ৳')).toBe('বাংলা ৳');
  });

  it('a Bengali document writes text without letters in Noto Sans unless Noto Sans Bengali has every character', () => {
    expect(scriptOfLanguage('bn')).toBe('beng');
    expect(scriptRuns('INR 4,128.82', 'beng')).toEqual([{ script: 'latin', text: 'INR 4,128.82' }]);
    expect(scriptRuns('4,128.82', 'beng')).toEqual([{ script: 'latin', text: '4,128.82' }]);
    expect(scriptRuns('₹ ', 'beng')).toEqual([{ script: 'beng', text: '₹ ' }]);
  });

  it('every character of the Bengali texts has a glyph in the font of its run (no ? and no box)', () => {
    const faces = { beng: fontkitFace('beng'), latin: fontkitFace('latin') } as const;
    for (const [key, value] of Object.entries(BN)) {
      for (const run of scriptRuns(value.replace(/\{\w+\}/g, 'X'), 'beng')) {
        expect(['beng', 'latin'], key).toContain(run.script);
        const font = faces[run.script as keyof typeof faces];
        for (const char of run.text)
          expect(font.hasGlyphForCodePoint(char.codePointAt(0)!), `${key}: ${char}`).toBe(true);
        const glyphs = font.layout(run.text).glyphs;
        expect(
          glyphs.filter((g) => g.id === 0 || g.name === 'dottedCircle'),
          key,
        ).toEqual([]);
      }
    }
  });

  it('shapes the conjuncts and vowel signs as Chrome does with the same font (AUDIT B.149)', () => {
    // glyph sequences recorded from Chrome (HarfBuzz) printing the same words in Noto Sans Bengali 3.011
    const font = fontkitFace('beng');
    const names = (word: string) => font.layout(word).glyphs.map((g) => g.name);
    expect(names('ক্ষ')).toEqual(['k_ssa-beng']);
    expect(names('কি')).toEqual(['iMatra-beng', 'ka-beng']); // ি before its consonant
    expect(names('কো')).toEqual(['eMatra-beng.init', 'ka-beng', 'aaMatra-beng']); // ো around it
    expect(names('র্ক')).toEqual(['ka-beng', 'reph-beng']);
    expect(names('জ্ঞ')).toEqual(['j_nya-beng']);
    expect(names('ত্র')).toEqual(['t_ra-beng']);
  });

  it('a Bengali invoice embeds Noto Sans Bengali and prints amounts and codes in Noto Sans', async () => {
    const pdf = await renderInvoicePdf(
      invoice({ customer: { ...invoice().customer, legal_name: 'সরস্বতী বিদ্যা মন্দির' } }),
      { language: 'bn', locale: 'bn-IN' },
    );
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(baseFonts(pdf)).toEqual(
      expect.arrayContaining([
        'NotoSansBengali-Bold',
        'NotoSansBengali-Regular',
        'NotoSans-Regular',
      ]),
    );
    const text = await pageText(pdf);
    // the text layer is in glyph order, as for Hindi: words without a left vowel sign extract exactly
    for (const word of [
      'রাজ্য',
      'না',
      'AT/2026-27/000042',
      'INR 4,128.82',
      '19ABCDE1234F1Z5',
      'GSTIN',
    ]) {
      expect(text).toContain(word);
    }
    expect(text).not.toContain('?');
    expect(text).not.toMatch(/[০-৯]/);
  });
});

describe('Bengali nukta letters (ED-106)', () => {
  it('hands fontkit one form of য়, ড়, ঢ়, so a vowel sign never gets a dotted circle', () => {
    expect(fontkitText('beng', 'হয়েছে বড়ো আষাঢ়ে')).toBe('হয়েছে বড়ো আষাঢ়ে');
    expect(fontkitText('deva', 'क़')).toBe('क़');
    // a font that first shaped the single character, then the two-character form (a customer name, then our texts)
    for (const face of ['beng', 'beng-bold']) {
      const font = fontkitFace(face);
      font.layout('হয়ে');
      for (const word of ['হয়েছে', 'ইনভয়েস', 'পড়ে']) {
        const names = font.layout(fontkitText('beng', word)).glyphs.map((g) => g.name);
        expect(names, word).not.toContain('dottedCircle');
      }
    }
  });
});
