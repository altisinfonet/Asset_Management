import { ApiError, createTypedClient } from '@assettracker/api-client';
import { NetworkError } from './auth-client';
import { PhotoError, searchPeople, sendCustody, undoCustody, uploadPhoto } from './custody-api';

interface Seen {
  method: string;
  path: string;
  headers: Headers;
  body: unknown;
}

/** The app's typed client over a fetch that answers `respond(request)`. */
function apiAnswering(respond: (seen: Seen) => Response | Promise<Response>) {
  const seen: Seen[] = [];
  const api = createTypedClient({
    baseUrl: 'http://192.168.1.101:3000',
    fetch: (async (input: RequestInfo | URL) => {
      const request = input as Request;
      const text = await request.text();
      const s = {
        method: request.method,
        path: new URL(request.url).pathname + new URL(request.url).search,
        headers: request.headers,
        body: text ? JSON.parse(text) : undefined,
      };
      seen.push(s);
      if (request.signal?.aborted) throw new DOMException('aborted', 'AbortError');
      return respond(s);
    }) as typeof fetch,
  });
  return { api, seen };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': status >= 400 ? 'application/problem+json' : 'application/json',
      ...headers,
    },
  });

describe('sendCustody', () => {
  it('sends the given Idempotency-Key and If-Match and returns the new ETag', async () => {
    const { api, seen } = apiAnswering(() =>
      json(201, { asset: { id: 'a1' }, assignment: { id: 'as1' } }, { etag: 'W/"8"' }),
    );
    const done = await sendCustody(
      api,
      'checkout',
      'a1',
      { person_id: 'p1' },
      {
        key: 'sheet-key-123',
        ifMatch: 'W/"7"',
      },
    );
    expect(seen[0]).toMatchObject({
      method: 'POST',
      path: '/v1/assets/a1/checkout',
      body: { person_id: 'p1' },
    });
    expect(seen[0]!.headers.get('idempotency-key')).toBe('sheet-key-123');
    expect(seen[0]!.headers.get('if-match')).toBe('W/"7"');
    expect(done).toMatchObject({ etag: 'W/"8"', replayed: false, assignment: { id: 'as1' } });
  });

  it('check-in and transfer paths; without an ETag no If-Match; a replay is reported', async () => {
    const { api, seen } = apiAnswering(() =>
      json(
        200,
        { asset: { id: 'a1' }, assignment: { id: 'as1' } },
        { 'idempotent-replayed': 'true' },
      ),
    );
    const done = await sendCustody(api, 'checkin', 'a1', {}, { key: 'k-12345678' });
    await sendCustody(api, 'transfer', 'a1', { person_id: 'p2' }, { key: 'k-87654321' });
    expect(seen.map((s) => s.path)).toEqual(['/v1/assets/a1/checkin', '/v1/assets/a1/transfer']);
    expect(seen[0]!.headers.get('if-match')).toBeNull();
    expect(done.replayed).toBe(true);
  });

  it('a refusal is an ApiError with the problem; no answer in time is a NetworkError', async () => {
    const refused = apiAnswering(() => json(409, { code: 'asset-already-checked-out' }));
    await expect(
      sendCustody(refused.api, 'checkout', 'a1', { person_id: 'p' }, { key: 'k-12345678' }),
    ).rejects.toMatchObject({ status: 409, code: 'asset-already-checked-out' });

    const silent = apiAnswering(() => new Promise<Response>(() => undefined));
    const slow = createTypedClient({
      baseUrl: 'http://192.168.1.101:3000',
      fetch: ((input: Request) =>
        new Promise((_resolve, reject) => {
          input.signal.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError')),
          );
        })) as unknown as typeof fetch,
    });
    void silent;
    await expect(
      sendCustody(slow, 'checkout', 'a1', { person_id: 'p' }, { key: 'k-12345678', timeoutMs: 20 }),
    ).rejects.toBeInstanceOf(NetworkError);
  });
});

describe('undoCustody', () => {
  it('names the assignment and the ETag the action answered with', async () => {
    const { api, seen } = apiAnswering(() => json(200, { asset: { id: 'a1' } }));
    await undoCustody(api, 'a1', 'as1', 'W/"8"', 'undo-key-1');
    expect(seen[0]).toMatchObject({
      path: '/v1/assets/a1/undo-custody',
      body: { assignment_id: 'as1' },
    });
    expect(seen[0]!.headers.get('if-match')).toBe('W/"8"');
    expect(seen[0]!.headers.get('idempotency-key')).toBe('undo-key-1');
  });
});

describe('uploadPhoto', () => {
  const photo = {
    uri: 'file:///doc/outbox/photos/p.jpg',
    size: 321,
    filename: 'photo.jpg',
    contentType: 'image/jpeg',
    createKey: 'create-key-1',
  };
  const created = {
    attachment: { id: 'att-1', scan_status: 'pending' },
    upload: {
      method: 'PUT',
      url: 'http://192.168.1.101:9000/b/k?sig',
      headers: { 'content-type': 'image/jpeg' },
    },
  };

  it('create (with its own retry key) -> PUT the file -> complete', async () => {
    const { api, seen } = apiAnswering((s) =>
      s.path === '/v1/attachments'
        ? json(201, created)
        : json(200, { id: 'att-1', scan_status: 'pending' }),
    );
    const uploader = jest.fn(async () => ({ status: 200 }));
    const progress = jest.fn();
    const att = await uploadPhoto(api, uploader, 'a1', photo, progress);
    expect(att.id).toBe('att-1');
    expect(seen[0]!.body).toEqual({
      entity_type: 'asset',
      entity_id: 'a1',
      kind: 'photo',
      filename: 'photo.jpg',
      content_type: 'image/jpeg',
      size_bytes: 321,
    });
    expect(seen[0]!.headers.get('idempotency-key')).toBe('create-key-1');
    expect(uploader).toHaveBeenCalledWith(
      {
        url: created.upload.url,
        method: 'PUT',
        headers: { 'content-type': 'image/jpeg' },
        fileUri: photo.uri,
      },
      progress,
    );
    expect(seen[1]!.path).toBe('/v1/attachments/att-1/complete');
    expect(seen[1]!.headers.get('idempotency-key')).toBe('create-key-1.complete');
  });

  it('a replayed PUT to a create-once S3 URL (412: the bytes are already stored) completes; without the header it is a refusal', async () => {
    const once = {
      ...created,
      upload: {
        ...created.upload,
        headers: { 'content-type': 'image/jpeg', 'if-none-match': '*' },
      },
    };
    const { api, seen } = apiAnswering((s) =>
      s.path === '/v1/attachments'
        ? json(201, once)
        : json(200, { id: 'att-1', scan_status: 'pending' }),
    );
    const uploader = jest.fn(async () => ({ status: 412 }));
    expect((await uploadPhoto(api, uploader, 'a1', photo)).id).toBe('att-1');
    expect(uploader).toHaveBeenCalledWith(
      expect.objectContaining({ headers: { 'content-type': 'image/jpeg', 'if-none-match': '*' } }),
      undefined,
    );
    expect(seen[1]!.path).toBe('/v1/attachments/att-1/complete');
    const plain = apiAnswering((s) =>
      s.path === '/v1/attachments' ? json(201, created) : json(200, {}),
    );
    await expect(
      uploadPhoto(plain.api, async () => ({ status: 412 }), 'a1', photo),
    ).rejects.toMatchObject({
      reason: 'storage',
    });
  });

  it('no connection -> network; storage refusal -> storage; server refusal -> refused; infected -> rejected', async () => {
    const offline = createTypedClient({
      baseUrl: 'http://x',
      fetch: (async () => {
        throw new NetworkError();
      }) as typeof fetch,
    });
    await expect(uploadPhoto(offline, jest.fn(), 'a1', photo)).rejects.toMatchObject({
      reason: 'network',
    });

    const ok = apiAnswering((s) =>
      s.path === '/v1/attachments' ? json(201, created) : json(200, {}),
    );
    await expect(
      uploadPhoto(ok.api, async () => ({ status: 403 }), 'a1', photo),
    ).rejects.toMatchObject({
      reason: 'storage',
    });
    await expect(
      uploadPhoto(ok.api, async () => Promise.reject(new NetworkError()), 'a1', photo),
    ).rejects.toMatchObject({ reason: 'network' });

    const tooBig = apiAnswering(() =>
      json(422, { code: 'validation', detail: 'The file is too large.' }),
    );
    const err = await uploadPhoto(tooBig.api, jest.fn(), 'a1', photo).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PhotoError);
    expect(err).toMatchObject({ reason: 'refused', message: 'The file is too large.' });

    const infected = apiAnswering((s) =>
      s.path === '/v1/attachments'
        ? json(201, created)
        : json(200, { id: 'att-1', scan_status: 'infected' }),
    );
    await expect(
      uploadPhoto(infected.api, async () => ({ status: 200 }), 'a1', photo),
    ).rejects.toMatchObject({
      reason: 'rejected',
    });
  });
});

describe('pickers', () => {
  it('people: active ones, by name, first 15, searched by q', async () => {
    const { api, seen } = apiAnswering(() =>
      json(200, { data: [{ id: 'p1', display_name: 'Ana Silva', email: 'ana@x' }], page: {} }),
    );
    expect(await searchPeople(api, ' ana ')).toEqual([
      { id: 'p1', label: 'Ana Silva', detail: 'ana@x' },
    ]);
    const url = new URL(`http://x${seen[0]!.path}`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      limit: '15',
      sort: 'display_name',
      status: 'active',
      q: 'ana',
    });
  });

  it('a failed search throws (the picker says so)', async () => {
    const { api } = apiAnswering(() => json(500, {}));
    await expect(searchPeople(api, 'x')).rejects.toBeInstanceOf(ApiError);
  });
});
