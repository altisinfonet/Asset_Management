import { ApiError } from '@assettracker/api-client';
import {
  classifyScannedCode,
  createBody,
  explainCreateFailure,
  validateCreate,
} from './quick-create';

describe('what an unknown scanned code can become (ED-50)', () => {
  it('an Asset Tracker label (QR URL or bare label code) is never adopted', () => {
    expect(
      classifyScannedCode('https://assets.acme.example/s/0f3c9a7b2e4d4c1a9b8e7d6c5b4a3f21'),
    ).toEqual({
      kind: 'label',
      code: '0f3c9a7b2e4d4c1a9b8e7d6c5b4a3f21',
    });
    expect(classifyScannedCode('http://192.168.1.10:3001/s/abc')).toMatchObject({ kind: 'label' });
    expect(classifyScannedCode('/s/abc')).toMatchObject({ kind: 'label' });
    expect(classifyScannedCode('0F3C9A7B2E4D4C1A9B8E7D6C5B4A3F21')).toMatchObject({
      kind: 'label',
    });
  });

  it('a tag-shaped code is suggested as the tag; the organisation prefixes count', () => {
    expect(classifyScannedCode('AT-00950')).toEqual({
      kind: 'code',
      code: 'AT-00950',
      suggested: 'tag',
      tagPossible: true,
    });
    expect(
      classifyScannedCode('ACME-LT0042', { prefix: 'ACME-', categoryPrefixes: ['LT'] }),
    ).toMatchObject({ suggested: 'tag' });
    expect(classifyScannedCode('LT0042', { categoryPrefixes: ['LT'] })).toMatchObject({
      suggested: 'tag',
    });
  });

  it('a product barcode (EAN/UPC digits) is neither; anything else is the serial', () => {
    expect(classifyScannedCode('4006381333931')).toMatchObject({ suggested: 'none' });
    expect(classifyScannedCode('012345678905')).toMatchObject({ suggested: 'none' });
    expect(classifyScannedCode('5CG1234XYZ')).toMatchObject({
      suggested: 'serial',
      tagPossible: true,
    });
    expect(classifyScannedCode('SN 12 34')).toMatchObject({
      suggested: 'serial',
      tagPossible: false,
    });
    expect(classifyScannedCode('X'.repeat(65))).toMatchObject({ tagPossible: false });
  });
});

describe('the create form', () => {
  const form = {
    code: 'AT-00950',
    use: 'tag' as const,
    name: '',
    categoryId: 'c1',
    modelId: '',
    locationId: '',
  };

  it('needs a category; a tag must fit the contract', () => {
    expect(validateCreate(form)).toEqual({});
    expect(validateCreate({ ...form, categoryId: '' })).toEqual({
      category_id: 'Choose a category.',
    });
    expect(validateCreate({ ...form, code: 'A B' }).asset_tag).toMatch(/without spaces/);
    expect(validateCreate({ ...form, code: 'A B', use: 'serial' })).toEqual({});
  });

  it('puts the code where it was chosen to go', () => {
    expect(createBody({ ...form, name: ' Tablet ', modelId: 'm1', locationId: 'l1' })).toEqual({
      category_id: 'c1',
      asset_tag: 'AT-00950',
      name: 'Tablet',
      model_id: 'm1',
      location_id: 'l1',
    });
    expect(createBody({ ...form, use: 'serial' })).toEqual({
      category_id: 'c1',
      serial: 'AT-00950',
    });
    expect(createBody({ ...form, use: 'none' })).toEqual({ category_id: 'c1' });
  });

  it('explains a taken tag and a role without asset:create', () => {
    expect(
      explainCreateFailure(
        new ApiError('x', 422, { errors: [{ pointer: '/asset_tag', code: 'taken' }] }),
      ).title,
    ).toBe('This tag is taken');
    expect(explainCreateFailure(new ApiError('x', 403, {})).body).toMatch(/cannot create assets/);
  });
});
