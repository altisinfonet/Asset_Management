import { strToU8, zipSync } from 'fflate';
import type { Cell } from './csv.js';

/**
 * XLSX for exports (M5-RPT-02, ED-72): a minimal Office Open XML workbook written by hand and zipped with fflate
 * (already a dependency: the import templates and the data export use it), so no spreadsheet library is added. One
 * sheet, a bold header row that stays in view (frozen pane), text as inline strings (no shared string table),
 * numbers as numbers, dates and timestamps as real Excel dates (serial days since 1899-12-30, UTC) with a date
 * format, booleans as `yes` / `no`. A cell is never a formula (no `<f>` element is ever written), so the CSV formula
 * guard is not needed: a text that starts with `=` stays text. Characters XML 1.0 cannot hold are dropped.
 */

/** A typed cell: a Date is written as an Excel date, `dateOnly` without the time. */
export type XlsxCell = Cell | { date: Date; dateOnly: boolean };

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

/** Column letters: 0 -> A, 25 -> Z, 26 -> AA. */
export function columnName(i: number): string {
  let n = i + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function xmlText(value: string): string {
  let out = '';
  for (const ch of value) {
    const c = ch.codePointAt(0)!;
    // XML 1.0 characters only: tab, line feed, carriage return and U+0020 upwards (no lone surrogates, no FFFE/FFFF)
    if (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) continue;
    if (c === 0xfffe || c === 0xffff || (c >= 0xd800 && c <= 0xdfff)) continue;
    if (ch === '&') out += '&amp;';
    else if (ch === '<') out += '&lt;';
    else if (ch === '>') out += '&gt;';
    else if (ch === '"') out += '&quot;';
    else out += ch;
  }
  return out;
}

/** Days since 1899-12-30 (the Excel epoch), with the time of day as the fraction. */
export function excelSerial(d: Date): number {
  return (d.getTime() - Date.UTC(1899, 11, 30)) / 86_400_000;
}

// style ids of cellXfs below
const STYLE = { plain: 0, header: 1, date: 2, datetime: 3 } as const;

const STYLES = `${XML_HEAD}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/><numFmt numFmtId="165" formatCode="yyyy-mm-dd hh:mm"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

function cellXml(ref: string, value: XlsxCell, style?: number): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object' && 'raw' in value) {
    // ED-86: only a regional CSV makes these; written as text if one ever reaches a sheet
    return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlText(value.raw)}</t></is></c>`;
  }
  if (typeof value === 'object') {
    const s = value.dateOnly ? STYLE.date : STYLE.datetime;
    return `<c r="${ref}" s="${s}"><v>${excelSerial(value.date)}</v></c>`;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value)
      ? `<c r="${ref}"${style ? ` s="${style}"` : ''}><v>${value}</v></c>`
      : '';
  }
  const text = typeof value === 'boolean' ? (value ? 'yes' : 'no') : value;
  return `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ''}><is><t xml:space="preserve">${xmlText(text)}</t></is></c>`;
}

/**
 * Accumulates the rows of one sheet (the storage port takes a buffer, like the CSV). `rows` counts the data rows,
 * not the header.
 */
export class XlsxWriter {
  private readonly parts: string[] = [];
  rows = 0;

  constructor(
    private readonly header: readonly string[],
    private readonly sheetName = 'Report',
  ) {
    this.parts.push(this.row(1, header, STYLE.header));
  }

  add(values: readonly XlsxCell[]): void {
    this.rows += 1;
    this.parts.push(this.row(this.rows + 1, values));
  }

  private row(r: number, values: readonly XlsxCell[], style?: number): string {
    const cells = values.map((v, c) => cellXml(`${columnName(c)}${r}`, v, style)).join('');
    return `<row r="${r}">${cells}</row>`;
  }

  toBuffer(): Buffer {
    const lastCol = columnName(Math.max(0, this.header.length - 1));
    const sheet = `${XML_HEAD}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${lastCol}${this.rows + 1}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetData>${this.parts.join('')}</sheetData></worksheet>`;
    const name = xmlText(this.sheetName.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Report');
    const files: Record<string, Uint8Array> = {
      '[Content_Types].xml': strToU8(
        `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
      ),
      '_rels/.rels': strToU8(
        `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      ),
      'xl/workbook.xml': strToU8(
        `${XML_HEAD}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      ),
      'xl/_rels/workbook.xml.rels': strToU8(
        `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
      ),
      'xl/styles.xml': strToU8(STYLES),
      'xl/worksheets/sheet1.xml': strToU8(sheet),
    };
    return Buffer.from(zipSync(files, { level: 6 }));
  }
}

export const XLSX_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
