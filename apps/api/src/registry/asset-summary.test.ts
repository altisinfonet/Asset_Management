import { describe, expect, it } from 'vitest';
import { assetCountSql } from './asset-queries.js';
import {
  SUMMARY_COUNT_QUERIES,
  TREND_WEEKS,
  assetSummarySql,
  pointCutoff,
  trendWeekEnds,
} from './asset-summary.js';
import { assetListSchema } from './schemas.js';

/** Whitespace collapsed and placeholders numbered alike (`$1`, `$7` -> `$?`). */
const flat = (s: string) => s.replace(/\s+/g, ' ').replace(/\$\d+/g, '$?');

describe('asset summary (GET /v1/assets/summary)', () => {
  it('12 week ends, oldest first, 7 days apart, the last one today', () => {
    const ends = trendWeekEnds('2026-12-02');
    expect(ends).toHaveLength(TREND_WEEKS);
    expect(ends.at(-1)).toBe('2026-12-02');
    expect(ends[0]).toBe('2026-09-16');
    for (let i = 1; i < ends.length; i++) {
      expect(Date.parse(ends[i]!) - Date.parse(ends[i - 1]!)).toBe(7 * 86_400_000);
    }
    // across a year boundary and a leap day
    expect(trendWeekEnds('2028-03-01').slice(-2)).toEqual(['2028-02-23', '2028-03-01']);
    expect(trendWeekEnds('2027-01-05').slice(-2)).toEqual(['2026-12-29', '2027-01-05']);
    expect(() => trendWeekEnds('yesterday')).toThrow();
  });

  it('a point is taken at the end of its day: the start of the next UTC day', () => {
    expect(pointCutoff('2026-12-02')).toBe('2026-12-03T00:00:00.000Z');
    expect(pointCutoff('2026-12-31')).toBe('2027-01-01T00:00:00.000Z');
  });

  it('each count uses exactly the conditions of the list query it names', () => {
    const sql = assetSummarySql(trendWeekEnds('2026-12-02'));
    const text = flat(sql.text);
    for (const [key, query] of Object.entries(SUMMARY_COUNT_QUERIES)) {
      const list = flat(assetCountSql(assetListSchema.parse(query), []).text);
      const where = list.slice(list.indexOf(' where ') + ' where '.length);
      expect(text, key).toContain(`count(*) filter (where ${where}) as c_${key}`);
    }
    // the counts leave archived assets out like the list's default; the scan reads them for the trend
    expect(text).toContain('a.archived_at is null');
    expect(text).toMatch(/from app\.asset a where true$/);
  });

  it('a trend point counts assets created before its cutoff and not archived by then', () => {
    const sql = assetSummarySql(trendWeekEnds('2026-12-02'));
    const text = flat(sql.text);
    for (let i = 0; i < TREND_WEEKS; i++) expect(text).toContain(`as p${i}`);
    expect(text).toContain(
      'a.created_at < $?::timestamptz and (a.archived_at is null or a.archived_at >= $?::timestamptz)',
    );
    expect(sql.values).toContain('2026-12-03T00:00:00.000Z');
    expect(sql.values).toContain('2026-09-17T00:00:00.000Z');
  });
});
