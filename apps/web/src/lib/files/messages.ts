import type { Translator } from '@/i18n';
import type { UiError } from '@/lib/api';
import { formatByteUnit } from '@/lib/bytes';
import { uiErrorText } from '@/lib/error-text';
import type { Attachment } from '@/lib/registry/types';

type T = Translator['t'];

/**
 * "25 MB", "512 kB" in the decimal units the upload hints and the file list use, in the reader's regional format
 * (`locale`: "2,5 MB" in German, "25 Mo" in French).
 */
export function megabytes(bytes: number, locale = 'en'): string {
  if (bytes >= 1_000_000) return formatByteUnit(bytes / 1_000_000, 'megabyte', locale);
  return formatByteUnit(Math.max(1, Math.round(bytes / 1000)), 'kilobyte', locale, 0);
}

/**
 * The words for a refused upload, by the machine `code` of the problem's first field error
 * (`POST /v1/attachments` and `.../complete`). A type or extension refusal keeps the server's own
 * sentence, which names the allowed types; an unknown code falls back to the problem's text.
 */
export function uploadErrorText(t: T, error: UiError, limit?: number, locale = 'en'): string {
  const field = error.fieldErrors[0];
  const code = field?.code ?? error.code;
  switch (code) {
    case 'too-large':
    case 'payload-too-large':
      return limit
        ? t('files.errors.tooLarge', { limit: megabytes(limit, locale) })
        : t('files.errors.tooLargeNoLimit');
    case 'empty':
      return t('files.errors.empty');
    case 'photo-not-image':
      return t('files.errors.photoNotImage');
    case 'size-mismatch':
      return t('files.errors.sizeMismatch');
    case 'content-mismatch':
      return field
        ? t('files.errors.contentMismatch', { reason: field.message })
        : t('files.errors.contentMismatchBare');
    case 'not-supported':
    case 'not-found':
      return field?.message ?? uiErrorText(t, error);
    case 'upload-missing':
      return t('files.errors.uploadMissing');
    default:
      return field?.message ?? uiErrorText(t, error);
  }
}

/** Why a scan did not come out clean: the signature of an infected file, or the reason a scan failed. */
export function scanProblemText(t: T, attachment: Pick<Attachment, 'scan_status' | 'scan_detail'>) {
  const detail = attachment.scan_detail ?? '';
  if (attachment.scan_status === 'infected') {
    // clamd could not scan it to the end (AlertExceedsMax, AlertEncryptedArchive): not a virus, but rejected all the same
    if (/^Heuristics\.(Limits\.Exceeded|Encrypted)/.test(detail)) return t('files.scanUncheckable');
    return detail ? t('files.scanInfectedNamed', { name: detail }) : t('files.scanInfected');
  }
  if (attachment.scan_status === 'error') {
    return detail ? t('files.scanErrorNamed', { reason: detail }) : t('files.scanError');
  }
  return '';
}
