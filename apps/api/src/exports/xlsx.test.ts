import { Readable } from 'node:stream';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { XlsxWorkbook } from '../importer/xlsx-reader.js';
import { XlsxWriter, columnName, excelSerial } from './xlsx.js';

/** M5-RPT-02 (ED-72): the hand-written XLSX of report exports. */
describe('XlsxWriter', () => {
  it('names columns like a spreadsheet', () => {
    expect([0, 1, 25, 26, 27, 51, 52, 701, 702].map(columnName)).toEqual([
      'A',
      'B',
      'Z',
      'AA',
      'AB',
      'AZ',
      'BA',
      'ZZ',
      'AAA',
    ]);
  });

  it('counts days from the Excel epoch (1899-12-30), the time of day as the fraction', () => {
    expect(excelSerial(new Date(Date.UTC(1900, 0, 1)))).toBe(2);
    expect(excelSerial(new Date(Date.UTC(2026, 11, 7)))).toBe(46363);
    expect(excelSerial(new Date(Date.UTC(2026, 11, 7, 12)))).toBe(46363.5);
  });

  it('writes typed cells: text inline, numbers as numbers, dates with a date style, booleans as yes/no, no formula', () => {
    const w = new XlsxWriter(['Tag', 'Cost', 'Bought', 'Seen', 'Late', 'Empty'], 'Inventory');
    w.add([
      '=HYPERLINK("x")',
      1234.5,
      { date: new Date(Date.UTC(2026, 0, 31)), dateOnly: true },
      { date: new Date(Date.UTC(2026, 0, 31, 6)), dateOnly: false },
      true,
      null,
    ]);
    w.add(['a & <b> "c"\u0001', 0, null, null, false, undefined]);
    expect(w.rows).toBe(2);
    const files = unzipSync(new Uint8Array(w.toBuffer()));
    expect(Object.keys(files).sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/workbook.xml',
      'xl/worksheets/sheet1.xml',
    ]);
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml']!);
    expect(sheet).not.toContain('<f>');
    expect(sheet).toContain('<c r="A1" t="inlineStr" s="1">');
    expect(sheet).toContain(
      '<c r="A2" t="inlineStr"><is><t xml:space="preserve">=HYPERLINK(&quot;x&quot;)</t></is></c>',
    );
    expect(sheet).toContain('<c r="B2"><v>1234.5</v></c>');
    expect(sheet).toContain('<c r="C2" s="2"><v>46053</v></c>');
    expect(sheet).toContain('<c r="D2" s="3"><v>46053.25</v></c>');
    expect(sheet).toContain('<c r="E2" t="inlineStr"><is><t xml:space="preserve">yes</t></is></c>');
    expect(sheet).not.toContain('r="F2"');
    expect(sheet).toContain('a &amp; &lt;b&gt; &quot;c&quot;</t>');
    expect(sheet).toContain(
      '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>',
    );
    expect(sheet).toContain('<dimension ref="A1:F3"/>');
    expect(strFromU8(files['xl/workbook.xml']!)).toContain('<sheet name="Inventory"');
  });

  it('is read back by the importer: headers, text, numbers and dates', async () => {
    const w = new XlsxWriter(['Tag', 'Cost', 'Bought']);
    w.add(['LAP-1', 99.95, { date: new Date(Date.UTC(2025, 5, 1)), dateOnly: true }]);
    const book = await XlsxWorkbook.open(Readable.from([w.toBuffer()]));
    try {
      const rows: string[][] = [];
      for await (const r of book.rows(book.pick())) rows.push(r.cells);
      expect(rows[0]).toEqual(['Tag', 'Cost', 'Bought']);
      expect(rows[1]![0]).toBe('LAP-1');
      expect(rows[1]![1]).toBe('99.95');
      expect(rows[1]![2]).toMatch(/^2025-06-01/);
    } finally {
      await book.close();
    }
  });
});
