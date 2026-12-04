import type { components } from '@assettracker/api-client';
import { getApi } from '@/lib/api';
import { ORGANISATION_MANAGE } from '@/lib/onboarding/api';

/**
 * The full export of the organisation's data (M4-SHA-02, ED-63) over the generated client:
 * `POST /v1/data-exports` (one at a time: `409` while one is queued or running),
 * `GET /v1/data-exports` (the history, newest first), `GET /v1/data-exports/{id}` (status, phase and
 * progress) and `POST /v1/data-exports/{id}/download` (a short-lived signed link, audited). All four
 * need `organisation:manage` (an organisation-wide Administrator).
 */
type S = components['schemas'];
export type DataExport = S['DataExport'];
export type DataExportStatus = DataExport['status'];
export type DataExportList = S['DataExportList'];
export type DataExportDownload = S['DataExportDownload'];

/** Who may export the organisation's data (and see Settings > Data export). */
export const DATA_EXPORT_PERMISSION = ORGANISATION_MANAGE;

/** How often a queued or running export is read again. */
export const POLL_MS = 2000;

const http = () => getApi().http;

export const dataExportsApi = {
  async list(query: { limit?: number; cursor?: string } = {}): Promise<DataExportList> {
    const { data } = await http().GET('/v1/data-exports', { params: { query } });
    return data as DataExportList;
  },
  async get(id: string): Promise<DataExport> {
    const { data } = await http().GET('/v1/data-exports/{id}', { params: { path: { id } } });
    return data as DataExport;
  },
  async create(): Promise<DataExport> {
    const { data } = await http().POST('/v1/data-exports');
    return data as DataExport;
  },
  /** A fresh signed link (about two minutes): start the download at once. */
  async download(id: string): Promise<DataExportDownload> {
    const { data } = await http().POST('/v1/data-exports/{id}/download', {
      params: { path: { id } },
    });
    return data as DataExportDownload;
  },
};

/** The worker is still building the archive. */
export const isActive = (job: Pick<DataExport, 'status'>): boolean =>
  job.status === 'queued' || job.status === 'running';

/**
 * Starts the browser's download of `url` (a signed link that answers with
 * `Content-Disposition: attachment`; `filename` names it when the link is of this origin).
 */
export function startDownload(url: string, filename?: string | null): void {
  const link = document.createElement('a');
  link.href = url;
  if (filename) link.download = filename;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
}
