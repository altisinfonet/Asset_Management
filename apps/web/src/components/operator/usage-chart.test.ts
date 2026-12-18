import { describe, expect, it } from 'vitest';
import { axisLabels } from './usage-chart';

const CHAR = 6.6;
const GAP = 12;

/** The pixel boxes of the chosen labels, with the anchors the chart draws them with. */
function boxes(labels: string[], picked: number[], x: (i: number) => number) {
  const n = labels.length;
  return picked.map((i) => {
    const w = labels[i]!.length * CHAR;
    if (i === 0) return [x(i), x(i) + w] as const;
    if (i === n - 1) return [x(i) - w, x(i)] as const;
    return [x(i) - w / 2, x(i) + w / 2] as const;
  });
}

function hourly(count: number) {
  // the 7-day view: one point an hour, labels like "Dec 15, 10 PM"
  return Array.from(
    { length: count },
    (_, i) => `Dec ${14 + Math.floor(i / 24)}, ${String((i % 12) + 1).padStart(2, '0')} PM`,
  );
}

describe('axisLabels', () => {
  it.each([300, 420, 560, 760, 1100])(
    'never lets two time labels overlap, the end label included (plot %i px wide)',
    (plotW) => {
      const labels = hourly(168);
      const x = (i: number) => 48 + (i / (labels.length - 1)) * plotW;
      const picked = axisLabels(labels, x);
      const b = boxes(labels, picked, x);
      for (let k = 1; k < b.length; k += 1) {
        expect(b[k]![0]).toBeGreaterThanOrEqual(b[k - 1]![1] + GAP);
      }
      expect(picked[0]).toBe(0);
      expect(picked.length).toBeGreaterThanOrEqual(2);
      expect(picked.at(-1)).toBe(labels.length - 1);
    },
  );

  it('shows only the first label when even the first and last would touch', () => {
    const labels = hourly(24);
    const x = (i: number) => 48 + (i / 23) * 100;
    expect(axisLabels(labels, x)).toEqual([0]);
  });

  it('handles no point and a single point', () => {
    expect(axisLabels([], () => 0)).toEqual([]);
    expect(axisLabels(['Dec 18'], () => 100)).toEqual([0]);
  });

  it('keeps short daily labels close together when they fit', () => {
    const labels = Array.from({ length: 7 }, (_, i) => `Dec ${12 + i}`);
    const x = (i: number) => 48 + (i / 6) * 700;
    expect(axisLabels(labels, x)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
});
