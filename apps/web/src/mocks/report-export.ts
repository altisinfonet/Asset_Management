import { problem } from './http';
import { validation } from './registry-handlers';
import {
  exportCell,
  exportColumns,
  parseFilters,
  reportRows,
  sortRows,
  sortTerms,
  unknownParams,
  type ExportCell,
} from './report-data';
import {
  REPORT_PERMISSION,
  mayRun,
  reportByKey,
  type MockReportDefinition,
} from './report-definitions';
import type { ScopedUser } from './scope';

/**
 * A standard report as an export (`POST /v1/exports` with resource `report`, M5-RPT-02, ED-72), as the API's
 * `ReportsService.exportFilters` and `ExportRunner.buildReport` do it: `filters.report` names the report, the other
 * filters are its own (an unknown name is `422 unknown-filter`, a bad value `422 invalid`), the columns must be the
 * report's, and the file has every row in the report's default order, headed by the column labels. Mock-only.
 */

/** The filters of an export in query-string form (lists comma-separated). */
export function queryRecord(filters: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(filters)
      .filter(([, v]) => v !== undefined && v !== null)
      .map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : String(v)]),
  );
}

/** Checks a report export: the report, the caller's permissions, the filters and the columns. */
export function checkReportExport(
  filters: Record<string, unknown>,
  columns: readonly string[],
  user: ScopedUser,
): { ok: true; def: MockReportDefinition } | { ok: false; response: Response } {
  const { report, ...rest } = queryRecord(filters);
  if (!report) {
    return {
      ok: false,
      response: validation([
        { pointer: '/filters/report', message: 'is required (a report key)', code: 'required' },
      ]),
    };
  }
  const def = reportByKey(report);
  if (!def) {
    return {
      ok: false,
      response: validation([
        { pointer: '/filters/report', message: 'No such report.', code: 'not-found' },
      ]),
    };
  }
  if (!mayRun(user.permissions, def)) {
    return {
      ok: false,
      response: problem(403, 'forbidden', 'You do not have permission to do this', {
        detail: `Exporting the ${def.name} report needs the ${[REPORT_PERMISSION, ...def.requires].join(', ')} permissions.`,
      }),
    };
  }
  const unknown = unknownParams(def, Object.keys(rest), false);
  if (unknown.length > 0) {
    return {
      ok: false,
      response: validation(
        unknown.map((k) => ({
          pointer: `/filters/${k}`,
          message: `is not a filter of the ${def.name} report`,
          code: 'unknown-filter',
        })),
      ),
    };
  }
  const parsed = parseFilters(def, rest);
  if (!parsed.ok) {
    return {
      ok: false,
      response: problem(422, 'validation', 'Validation failed', {
        detail: 'The filters are not valid.',
        errors: parsed.errors.map((e) => ({
          pointer: `/filters/${e.key}`,
          message: e.message,
          code: 'invalid',
        })),
      }),
    };
  }
  const badColumns = columns.filter((c) => !def.columns.some((d) => d.key === c));
  if (badColumns.length > 0) {
    return {
      ok: false,
      response: validation(
        badColumns.map((c) => ({
          pointer: '/columns',
          message: `"${c}" is not a column of the ${def.name} report`,
          code: 'invalid',
        })),
      ),
    };
  }
  return { ok: true, def };
}

/** The header (column labels) and the rows of a report export, in the report's default order. */
export function reportExportTable(
  def: MockReportDefinition,
  filters: Record<string, unknown>,
  columns: readonly string[],
  user: ScopedUser,
  xlsx: boolean,
): { header: string[]; rows: ExportCell[][] } {
  const { report: _report, ...rest } = queryRecord(filters);
  const parsed = parseFilters(def, rest);
  const terms = sortTerms(def, undefined);
  const rows =
    parsed.ok && terms.ok ? sortRows(reportRows(def, parsed.filters, user), terms.terms) : [];
  const cols = exportColumns(def, columns);
  return {
    header: cols.map((c) => c.label),
    rows: rows.map((row) => cols.map((c) => exportCell(c, row, xlsx))),
  };
}
