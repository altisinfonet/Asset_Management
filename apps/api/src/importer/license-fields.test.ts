import { describe, expect, it } from 'vitest';
import { FIELD_SPECS, suggestMapping } from './fields.js';
import { checkMapping } from './mapper.js';
import { PRESETS, presetOf } from './presets.js';
import { templateCsv, templateOf } from './template-files.js';
import { optionsSchema } from './types.js';
import { MASKED, maskCells, secretColumns } from './importer.service.js';

const OPTIONS = optionsSchema.parse({});

describe('licence imports (M5-LIC-04): fields, mapping and templates', () => {
  it('maps the columns of a Snipe-IT licence export', () => {
    const headers = [
      'Name',
      'Product Key',
      'Seats',
      'Manufacturer',
      'Supplier',
      'Order Number',
      'Purchase Date',
      'Purchase Cost',
      'Expiration Date',
      'Licensed to Name',
      'Notes',
    ];
    const targets = suggestMapping('license', headers).map((s) => s.target);
    expect(targets).toEqual([
      'name',
      'key',
      'seats',
      'manufacturer',
      'vendor',
      'order_number',
      'purchase_date',
      'purchase_cost',
      'expiration_date',
      'licensed_to',
      'notes',
    ]);
  });

  it('maps a seats file: licence, person by email, asset tag', () => {
    const targets = suggestMapping('license_seat', ['Licence', 'Email', 'Asset tag', 'Note']).map(
      (s) => s.target,
    );
    expect(targets).toEqual(['license', 'assigned_to', 'asset', 'note']);
  });

  it('a licence import needs the product and the seats; a seat import a licence and a holder', () => {
    const lic = checkMapping(
      'license',
      { columns: [{ index: 0, target: 'key' }] },
      OPTIONS,
      new Set(),
      1,
    );
    expect(lic.map((i) => i.field)).toEqual(['name', 'seats']);
    const ok = checkMapping(
      'license',
      {
        columns: [
          { index: 0, target: 'name' },
          { index: 1, target: 'seats' },
        ],
      },
      OPTIONS,
      new Set(),
      2,
    );
    expect(ok).toEqual([]);
    const seat = checkMapping(
      'license_seat',
      { columns: [{ index: 0, target: 'note' }] },
      OPTIONS,
      new Set(),
      1,
    );
    expect(seat.map((i) => i.field)).toEqual(['license', 'assigned_to']);
    expect(
      checkMapping(
        'license_seat',
        {
          columns: [
            { index: 0, target: 'license' },
            { index: 1, target: 'asset' },
          ],
        },
        OPTIONS,
        new Set(),
        2,
      ),
    ).toEqual([]);
    // custom fields stay asset-only
    expect(
      checkMapping(
        'license',
        { columns: [{ index: 0, target: 'cf:x' }] },
        OPTIONS,
        new Set(['x']),
        1,
      ).map((i) => i.code),
    ).toContain('target');
  });

  it('ships a template for licences and one for seats, whose headers map back to their targets', () => {
    for (const key of ['licenses', 'license_seats'] as const) {
      const preset = presetOf(key)!;
      expect(preset).toBeDefined();
      const content = templateOf(preset);
      const suggested = suggestMapping(preset.entity_type, content.headers).map((s) => s.target);
      expect(suggested).toEqual(preset.columns.map((c) => c.target));
      for (const c of preset.columns) {
        expect(FIELD_SPECS[preset.entity_type].some((s) => s.key === c.target)).toBe(true);
      }
      expect(templateCsv(content).toString('utf8')).toContain(content.headers[0]);
    }
    expect(PRESETS.map((p) => p.entity_type)).toEqual(
      expect.arrayContaining(['license', 'license_seat']),
    );
  });

  it('the key column of a licence import is masked in the row reports, nothing else is', () => {
    const mapping = {
      columns: [
        { index: 0, target: 'name' },
        { index: 1, target: 'key' },
      ],
    };
    const secrets = secretColumns({ entity_type: 'license', mapping });
    expect([...secrets]).toEqual([1]);
    expect(maskCells(['Office', 'ABCD-1234'], secrets)).toEqual(['Office', MASKED]);
    expect(maskCells(['Office', ''], secrets)).toEqual(['Office', '']);
    expect(secretColumns({ entity_type: 'asset', mapping }).size).toBe(0);
  });
});
