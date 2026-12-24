/**
 * What the phone calls a scanned label before an answer (B.51): a label code is "the scanned label",
 * or its tag once an answer in this session named it; typed tags and barcodes stay as they are; the
 * queue's drafts read the same.
 */
import {
  forgetLabels,
  isLabelCode,
  knownTag,
  rememberLabel,
  SCANNED_LABEL,
  sentenceStart,
  shownCode,
} from './label-names';
import { deviceName, loanDraft, returnDraft, scannedDevice } from './loans-api';
import { scanDraft } from './stocktake-api';

const LABEL = 'f65fd013a9c24b7e8d1f0e3c5b6e00ea';

beforeEach(() => forgetLabels());

describe('label names (B.51)', () => {
  it('a label code is 32 hexadecimal characters; tags, serials and barcodes are not', () => {
    expect(isLabelCode(LABEL)).toBe(true);
    expect(isLabelCode(LABEL.toUpperCase())).toBe(true);
    expect(isLabelCode('AT-00311')).toBe(false);
    expect(isLabelCode('5CG1234XYZ')).toBe(false);
    expect(isLabelCode('4006381333931')).toBe(false);
    expect(isLabelCode(`${LABEL}0`)).toBe(false);
  });

  it('"the scanned label" until an answer names its tag; then the tag; sign-out forgets it', () => {
    expect(shownCode(LABEL)).toBe(SCANNED_LABEL);
    expect(knownTag(LABEL)).toBeNull();
    rememberLabel(LABEL, 'AT-00315');
    expect(shownCode(LABEL)).toBe('AT-00315');
    expect(shownCode(LABEL.toUpperCase())).toBe('AT-00315');
    // a tag or a barcode is never remembered as a label, and shows as is
    rememberLabel('AT-00311', 'AT-99999');
    expect(shownCode('AT-00311')).toBe('AT-00311');
    forgetLabels();
    expect(shownCode(LABEL)).toBe(SCANNED_LABEL);
  });

  it('a sentence starts with a capital only for the words', () => {
    expect(sentenceStart(SCANNED_LABEL)).toBe('The scanned label');
    expect(sentenceStart('at-311')).toBe('at-311');
  });
});

describe("the queue's words for a scanned label (B.51)", () => {
  it('a loan and a return of an unknown label: no code shown, no tag to set in the code font', () => {
    const device = scannedDevice(LABEL);
    expect(device).toEqual({ id: null, tag: '', labelCode: LABEL });
    expect(deviceName(device)).toBe(SCANNED_LABEL);
    const loan = loanDraft({
      poolId: 'pool-1',
      personId: 'p1',
      personName: 'Alice Johansen',
      code: LABEL,
      device,
      due: '2026-12-10',
      key: 'k1',
    });
    expect(loan.summary).toBe('Lend the device of the scanned label to Alice Johansen');
    expect(loan.assetTag).toBe('');
    expect(loan.body).toEqual({
      person_id: 'p1',
      codes: [LABEL],
      expected_return: '2026-12-10',
      acceptance_from_setting: true,
    });
    const back = returnDraft({ code: LABEL, device, key: 'k2' });
    expect(back.summary).toBe('Return the device of the scanned label');
  });

  it('a label seen earlier in the session reads its tag; a typed tag stays as typed', () => {
    rememberLabel(LABEL, 'CHR-00009');
    expect(returnDraft({ code: LABEL, device: scannedDevice(LABEL), key: 'k' }).summary).toBe(
      'Return CHR-00009',
    );
    expect(returnDraft({ code: 'AT-7', device: scannedDevice('AT-7'), key: 'k' }).summary).toBe(
      'Return AT-7',
    );
  });

  it("a stocktake scan: 'Count the scanned label in …', the tag once known, a typed tag as is", () => {
    const draft = (code: string) =>
      scanDraft({ stocktakeId: 's1', stocktakeName: 'Room 101', code, key: 'k' });
    expect(draft(LABEL).summary).toBe('Count the scanned label in Room 101');
    expect(draft(LABEL).assetTag).toBe('');
    expect(draft(LABEL).body).toEqual({ code: LABEL });
    rememberLabel(LABEL, 'AT-00010');
    expect(draft(LABEL).summary).toBe('Count AT-00010 in Room 101');
    expect(draft('AT-00011').summary).toBe('Count AT-00011 in Room 101');
  });
});
