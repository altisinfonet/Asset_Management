import { describe, expect, it } from 'vitest';
import { modelStockListSql } from './model-stock.js';
import { modelStockListSchema, receiptCreateSchema, RECEIPT_MAX_UNITS } from './schemas.js';

const sqlOf = (query: Record<string, string>, after?: [string, string]) =>
  modelStockListSql(modelStockListSchema.parse(query), after).text.replace(/\s+/g, ' ');

describe('model stock SQL (M2-REG-04, ED-42)', () => {
  it('pages the models first and counts only the models of the page', () => {
    const sql = sqlOf({ limit: '20' });
    expect(sql).toMatch(/with page as \(.*limit \$\d+ \), c as \(/);
    expect(sql).toContain('where a.model_id in (select id from page)');
    expect(sql).not.toContain('cand');
    // no location scope outside a scoped request
    expect(sql).toContain('and true group by a.model_id');
  });

  it('a low-stock filter counts the candidate models before paging, and "true" keeps only models with a minimum', () => {
    const low = sqlOf({ low_stock: 'true' });
    expect(low).toContain('m.min_in_stock is not null');
    expect(low).toContain('where a.model_id in (select id from cand)');
    expect(low).toMatch(
      /where \(m\.min_in_stock is not null and coalesce\(c\.in_stock, 0\) <= m\.min_in_stock\)/,
    );
    const notLow = sqlOf({ low_stock: 'false' });
    expect(notLow).toContain('where not (m.min_in_stock is not null');
  });

  it('the cursor is a (name, id) keyset; q escapes LIKE wildcards', () => {
    const sql = modelStockListSql(modelStockListSchema.parse({ q: '50%_x' }), ['Dell', 'id']);
    expect(sql.text).toContain('(m.name, m.id) > (');
    expect(sql.values).toContain('%50\\%\\_x%');
  });

  it('counts every live unit in total and keeps archived ones apart', () => {
    const sql = sqlOf({});
    expect(sql).toContain('count(*) filter (where a.archived_at is null)::int as total');
    expect(sql).toContain("s.state_type in ('undeployable', 'pending', 'archived')");
    expect(sql).toContain('count(*) filter (where a.archived_at is not null)::int as archived');
  });
});

describe('receipt body (ED-42)', () => {
  const model_id = '0197a3c2-1b6e-7c3a-8d41-2f5b6a7c8d93';
  it('trims serials, refuses blank ones and more than the limit', () => {
    expect(receiptCreateSchema.parse({ model_id, serials: [' A1 '] }).serials).toEqual(['A1']);
    expect(receiptCreateSchema.safeParse({ model_id, serials: ['A1', '  '] }).success).toBe(false);
    expect(receiptCreateSchema.safeParse({ model_id, serials: [] }).success).toBe(false);
    const many = Array.from({ length: RECEIPT_MAX_UNITS + 1 }, (_, i) => `S${i}`);
    expect(receiptCreateSchema.safeParse({ model_id, serials: many }).success).toBe(false);
    expect(
      receiptCreateSchema.safeParse({ model_id, serials: many.slice(0, RECEIPT_MAX_UNITS) })
        .success,
    ).toBe(true);
    expect(receiptCreateSchema.safeParse({ model_id, serials: ['A'], extra: 1 }).success).toBe(
      false,
    );
  });
});
