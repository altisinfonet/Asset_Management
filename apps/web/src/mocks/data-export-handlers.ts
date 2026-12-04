import type { components } from '@assettracker/api-client';
import { http, HttpResponse, type HttpHandler } from 'msw';
import { problem, requireSession } from './http';
import { currentOrganisationKey } from './onboarding-handlers';
import { onMockReset } from './state';
import { mutateW2, notify } from './w2-state';

/**
 * Mock of the full data export (M4-SHA-02, ED-63; openapi `createDataExport`, `listDataExports`,
 * `getDataExport`, `downloadDataExport`). One history per organisation, kept in `localStorage` like
 * the rest of the mock, seeded with a ready export from two days ago and one from three weeks ago
 * whose archive was deleted. A new export is `queued`, then every read of it moves it on (running at
 * 20, 55 and 85 %, then succeeded), so a page polling it sees it finish within a few reads; while it
 * is queued or running another one is `409`. The download link is a small (empty) zip as a `data:`
 * URL. Only `organisation:manage`. Mock-only.
 */
type DataExport = components['schemas']['DataExport'];

const PERMISSION = 'organisation:manage';
const KEY = 'at-mock-data-exports';
const DAY = 86_400_000;
const RETENTION_DAYS = 7;

/** The smallest valid zip archive (an end-of-central-directory record and nothing else). */
export const MOCK_ZIP_URL = 'data:application/zip;base64,UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA==';

interface MockDataExport extends DataExport {
  /** Reads of `GET /v1/data-exports/{id}` since it was asked for (drives the progress). */
  reads: number;
}

let memory: Record<string, MockDataExport[]> | undefined;

function all(): Record<string, MockDataExport[]> {
  if (memory) return memory;
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    memory = raw ? (JSON.parse(raw) as Record<string, MockDataExport[]>) : {};
  } catch {
    memory = {};
  }
  return memory;
}

function save(): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(all()));
  } catch {
    // storage unavailable: memory only
  }
}

onMockReset(() => {
  memory = undefined;
  try {
    globalThis.localStorage?.removeItem(KEY);
  } catch {
    // ignore
  }
});

const COUNTS = {
  assets: 480,
  categories: 12,
  manufacturers: 9,
  models: 31,
  locations: 18,
  departments: 6,
  people: 212,
  users: 8,
  custody: 960,
  repairs: 14,
  audit_log: 3120,
} as const;

const iso = (ms: number) => new Date(ms).toISOString();
const filenameOf = (ms: number) => `data-export-${iso(ms).slice(0, 10)}.zip`;

let sequence = 0;
function newId(): string {
  sequence += 1;
  const tail = (Date.now().toString(16) + sequence.toString(16).padStart(4, '0')).slice(-12);
  return `0190a6b2-00de-7000-8000-${tail.padStart(12, '0')}`;
}

function finished(
  id: string,
  createdMs: number,
  user: { id: string; name: string },
  status: 'succeeded' | 'expired',
): MockDataExport {
  return {
    id,
    status,
    phase: null,
    progress: 100,
    counts: { ...COUNTS, files: 64 },
    file_count: 64,
    size_bytes: 48_200_000,
    filename: filenameOf(createdMs),
    error: null,
    requested_by: user.id,
    requested_by_name: user.name,
    created_at: iso(createdMs),
    started_at: iso(createdMs + 5_000),
    completed_at: iso(createdMs + 95_000),
    expires_at: iso(createdMs + 95_000 + RETENTION_DAYS * DAY),
    reads: 0,
  };
}

/** The history of the session's organisation, seeded on first use. */
function historyOf(user: { id: string; name: string }): MockDataExport[] {
  const key = currentOrganisationKey() ?? 'default';
  const records = all();
  if (!records[key]) {
    const now = Date.now();
    records[key] = [
      finished('0190a6b2-00de-7000-8000-000000000002', now - 2 * DAY, user, 'succeeded'),
      finished('0190a6b2-00de-7000-8000-000000000001', now - 21 * DAY, user, 'expired'),
    ];
    save();
  }
  return records[key]!;
}

/** The archive of a succeeded export is deleted once `expires_at` has passed. */
function settle(job: MockDataExport): void {
  if (job.status === 'succeeded' && job.expires_at && Date.parse(job.expires_at) <= Date.now()) {
    job.status = 'expired';
  }
}

const PHASES = [
  { progress: 20, phase: 'data/assets.csv' },
  { progress: 55, phase: 'files' },
  { progress: 85, phase: 'storing' },
];

/** One read of a queued or running export moves it on a step; the last step finishes it. */
function advance(job: MockDataExport): void {
  if (job.status !== 'queued' && job.status !== 'running') return;
  job.reads += 1;
  const step = PHASES[job.reads - 1];
  if (step) {
    job.status = 'running';
    job.started_at ??= iso(Date.now());
    job.progress = step.progress;
    job.phase = step.phase;
    return;
  }
  const now = Date.now();
  job.status = 'succeeded';
  job.phase = null;
  job.progress = 100;
  job.counts = { ...COUNTS, files: 64 };
  job.file_count = 64;
  job.size_bytes = 48_350_000;
  job.filename = filenameOf(Date.parse(job.created_at));
  job.completed_at = iso(now);
  job.expires_at = iso(now + RETENTION_DAYS * DAY);
  mutateW2((data) =>
    notify(data, job.requested_by, {
      type: 'data_export.ready',
      title: 'Your data export is ready',
      body: `The export of all of your organisation's data (46 MB) is ready. Download it from Settings > Data export; it is deleted after ${RETENTION_DAYS} days.`,
      link: '/settings/data-export',
      entity_type: 'data_export',
      entity_id: job.id,
    }),
  );
}

const view = ({ reads: _reads, ...job }: MockDataExport): DataExport => job;

export const dataExportHandlers: HttpHandler[] = [
  http.post('/v1/data-exports', ({ request }) => {
    const guard = requireSession(request, { mutation: true, permission: PERMISSION });
    if (!guard.ok) return guard.response;
    const user = { id: guard.user.id, name: guard.user.display_name };
    const history = historyOf(user);
    history.forEach(settle);
    if (history.some((e) => e.status === 'queued' || e.status === 'running')) {
      return problem(409, 'conflict', 'A data export is already running', {
        detail: 'Your organisation already has a data export queued or running. Wait for it.',
      });
    }
    const job: MockDataExport = {
      id: newId(),
      status: 'queued',
      phase: null,
      progress: 0,
      counts: {},
      file_count: null,
      size_bytes: null,
      filename: null,
      error: null,
      requested_by: user.id,
      requested_by_name: user.name,
      created_at: iso(Date.now()),
      started_at: null,
      completed_at: null,
      expires_at: null,
      reads: 0,
    };
    history.unshift(job);
    save();
    return HttpResponse.json(view(job), {
      status: 202,
      headers: { Location: `/v1/data-exports/${job.id}`, 'Retry-After': '2' },
    });
  }),

  http.get('/v1/data-exports', ({ request }) => {
    const guard = requireSession(request, { permission: PERMISSION });
    if (!guard.ok) return guard.response;
    const history = historyOf({ id: guard.user.id, name: guard.user.display_name });
    history.forEach(settle);
    const params = new URL(request.url).searchParams;
    const statuses = params.getAll('status').flatMap((s) => s.split(',').filter(Boolean));
    const limit = Math.min(Math.max(Number(params.get('limit') ?? 25) || 25, 1), 100);
    const offset = Number(params.get('cursor') ?? 0) || 0;
    const rows = history
      .filter((e) => statuses.length === 0 || statuses.includes(e.status))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    const page = rows.slice(offset, offset + limit);
    const more = offset + limit < rows.length;
    return HttpResponse.json({
      data: page.map(view),
      page: { next_cursor: more ? String(offset + limit) : null, has_more: more },
    });
  }),

  http.get('/v1/data-exports/:id', ({ request, params }) => {
    const guard = requireSession(request, { permission: PERMISSION });
    if (!guard.ok) return guard.response;
    const history = historyOf({ id: guard.user.id, name: guard.user.display_name });
    const job = history.find((e) => e.id === params.id);
    if (!job) return problem(404, 'not-found', 'Data export not found');
    advance(job);
    settle(job);
    save();
    return HttpResponse.json(view(job));
  }),

  http.post('/v1/data-exports/:id/download', ({ request, params }) => {
    const guard = requireSession(request, { mutation: true, permission: PERMISSION });
    if (!guard.ok) return guard.response;
    const history = historyOf({ id: guard.user.id, name: guard.user.display_name });
    const job = history.find((e) => e.id === params.id);
    if (!job) return problem(404, 'not-found', 'Data export not found');
    settle(job);
    if (job.status !== 'succeeded') {
      return problem(409, 'conflict', 'This export cannot be downloaded', {
        detail:
          job.status === 'expired'
            ? 'The archive was deleted after the retention period.'
            : 'The export has not finished.',
      });
    }
    return HttpResponse.json({
      url: MOCK_ZIP_URL,
      expires_at: iso(Date.now() + 2 * 60_000),
      filename: job.filename,
      size_bytes: job.size_bytes,
    });
  }),
];
