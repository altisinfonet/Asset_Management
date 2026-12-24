import { describe, expect, it } from 'vitest';
import { STATUS_WEIGHTS } from '../seed/seed.js';
import { DEFAULT_STATUS_LABELS } from './status-labels.js';

describe('the default status labels of the sales demo (ED-110)', () => {
  it('are the 7 labels the demo data uses, in its order, with one default', () => {
    expect(DEFAULT_STATUS_LABELS.map((l) => l.name)).toEqual(STATUS_WEIGHTS.map(([name]) => name));
    expect(DEFAULT_STATUS_LABELS).toHaveLength(7);
    expect(DEFAULT_STATUS_LABELS.filter((l) => l.is_default)).toHaveLength(1);
  });
});
