import { inflateSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { en, INVOICE_CATALOGUES, type InvoiceCatalogue } from './invoice-texts.js';
import { renderInvoicePdf, type InvoiceRow } from './invoices.js';
import { printable, scriptOfLanguage, scriptRuns } from './pdf-fonts.js';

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
  'total.invoice': 'कुल',
  'total.credit': 'कुल जमा राशि',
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
    description: 'Asset Tracker Starter, monthly',
    period_start: null,
    period_end: null,
    currency: 'INR',
    amount_taxable: 349900,
    cgst: 31491,
    sgst: 31491,
    igst: 0,
    amount_total: 412882,
    tax_rate_bp: 1800,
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
