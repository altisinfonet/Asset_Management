import { http, HttpResponse, type HttpHandler } from 'msw';
import type { components } from '@axemtra/api-client';
import { problem as problemResponse, requireSession } from './http';
import { idempotent, pushEvent } from './m2-handlers';
import { readBody } from './registry-handlers';
import { mutateRegistry, registry } from './registry-state';
import type { MockAssignment, MockReceipt } from './registry-fixtures';

/**
 * Mock of `/v1/assignments/{id}/receipt` (V1.1-6, ED-109): the receiver's confirmation of a
 * hand-over, kept on the mock assignment. No mail is sent: a person with an e-mail address gets
 * `acceptance_link_sent_at`, one without does not.
 */
type S = components['schemas'];

const nowIso = () => new Date().toISOString();
const conflict = (detail: string) => problemResponse(409, 'conflict', 'Conflict', { detail });
const missing = () => problemResponse(404, 'not-found', 'Not found', {});

const personOf = (a: MockAssignment) => registry().people.find((p) => p.id === a.person_id);
const canAnswer = (a: MockAssignment) =>
  !a.checked_in_at &&
  !a.receipt?.sorted_at &&
  (a.acceptance_state === 'pending' || a.acceptance_state === 'declined');

function userRef(id: string | null | undefined) {
  const user = id ? registry().users.find((u) => u.id === id) : undefined;
  return user ? { id: user.id, name: user.display_name } : null;
}

function view(a: MockAssignment): S['ReceiptConfirmation'] {
  const data = registry();
  const asset = data.assets.find((x) => x.id === a.asset_id)!;
  const person = personOf(a);
  const receipt: MockReceipt = a.receipt ?? {};
  return {
    assignment_id: a.id,
    asset_id: asset.id,
    asset: {
      asset_tag: asset.asset_tag,
      name: asset.name ?? null,
      model_name: data.models.find((m) => m.id === asset.model_id)?.name ?? null,
    },
    person_id: a.person_id ?? null,
    person_name: person?.display_name ?? null,
    checked_out_at: a.checked_out_at,
    checked_out_by: userRef(a.checked_out_by),
    state: a.acceptance_state as S['ReceiptConfirmation']['state'],
    answered_at: receipt.answered_at ?? null,
    via: receipt.via ?? null,
    device: receipt.device ?? null,
    typed_name: receipt.typed_name ?? null,
    staff_user: userRef(receipt.staff_user_id),
    comment: receipt.comment ?? null,
    sorted_at: receipt.sorted_at ?? null,
    sorted_by: userRef(receipt.sorted_by),
    link_sent_at: a.acceptance_link_sent_at ?? null,
    can_send_link: !!person?.email && canAnswer(a),
  };
}

/** The hand-over of an id, or why it cannot be read: unknown (404) or never asked (409). */
function find(id: string): MockAssignment | Response {
  const found = registry().assignments.find((a) => a.id === id);
  if (!found?.asset_id) return missing();
  if (found.acceptance_state === 'not_required') {
    return conflict('Confirmation was not asked for this hand-over.');
  }
  return found;
}

/** Why a hand-over takes no answer. */
const refusal = (a: MockAssignment) =>
  a.checked_in_at
    ? 'This hand-over has ended.'
    : a.receipt?.sorted_at
      ? 'This report was already marked as sorted.'
      : 'This hand-over is already confirmed.';

function change(id: string, apply: (a: MockAssignment) => void): MockAssignment {
  return mutateRegistry((data) => {
    const a = data.assignments.find((x) => x.id === id)!;
    apply(a);
    a._v += 1;
    const current = data.assets.find((x) => x.id === a.asset_id)?.current_assignment;
    if (current?.assignment_id === a.id) current.acceptance_state = a.acceptance_state;
    return a;
  });
}

async function post(
  request: Request,
  id: string,
  run: (a: MockAssignment, body: Record<string, unknown>, userId: string) => Response,
): Promise<Response> {
  const guard = requireSession(request, { mutation: true, permission: 'asset:checkout' });
  if (!guard.ok) return guard.response;
  const body = (await readBody(request)) ?? {};
  return idempotent(request, guard.user.id, body, () => {
    const found = find(id);
    return found instanceof Response ? found : run(found, body, guard.user.id);
  });
}

export const receiptHandlers: HttpHandler[] = [
  http.get('/v1/assignments/:id/receipt', ({ request, params }) => {
    const guard = requireSession(request, { permission: 'asset:read' });
    if (!guard.ok) return guard.response;
    const found = find(String(params.id));
    return found instanceof Response ? found : HttpResponse.json(view(found));
  }),

  http.post('/v1/assignments/:id/receipt/confirm-here', ({ request, params }) =>
    post(request, String(params.id), (a, body, userId) => {
      if (!canAnswer(a)) return conflict(refusal(a));
      const input = body as S['ReceiptOnTheSpotRequest'];
      const typed = input.typed_name?.trim();
      if (!typed || !['confirmed', 'not_right'].includes(input.answer)) {
        return problemResponse(422, 'validation-failed', 'Validation failed', {
          errors: [{ pointer: '/typed_name', message: 'Required', code: 'invalid' }],
        });
      }
      const confirmed = input.answer === 'confirmed';
      const answered = change(a.id, (row) => {
        row.acceptance_state = confirmed ? 'accepted' : 'declined';
        row.receipt = {
          answered_at: nowIso(),
          via: 'on_the_spot',
          device: input.device,
          typed_name: typed,
          staff_user_id: userId,
          comment: confirmed ? (row.receipt?.comment ?? null) : (input.comment?.trim() ?? null),
        };
      });
      mutateRegistry((data) =>
        pushEvent(
          data,
          data.assets.find((x) => x.id === a.asset_id)!,
          confirmed ? 'receipt_confirmed' : 'receipt_reported',
          confirmed ? 'Receipt confirmed' : 'Reported as not right',
          userId,
          { assignmentId: a.id },
          { assignment_id: a.id, via: 'on_the_spot', device: input.device },
        ),
      );
      return HttpResponse.json(view(answered));
    }),
  ),

  http.post('/v1/assignments/:id/receipt/send-link', ({ request, params }) =>
    post(request, String(params.id), (a) => {
      if (!canAnswer(a)) return conflict(refusal(a));
      const person = personOf(a);
      if (!person?.email) {
        return conflict(
          `${person?.display_name ?? 'The receiver'} has no e-mail address. Add one on their page, or let them confirm on this screen.`,
        );
      }
      return HttpResponse.json(
        view(change(a.id, (row) => (row.acceptance_link_sent_at = nowIso()))),
      );
    }),
  ),

  http.post('/v1/assignments/:id/receipt/sorted', ({ request, params }) =>
    post(request, String(params.id), (a, _body, userId) => {
      if (a.checked_in_at || a.receipt?.sorted_at || a.acceptance_state !== 'declined') {
        return conflict('This hand-over was not reported as not right.');
      }
      const sorted = change(a.id, (row) => {
        row.receipt = { ...row.receipt, sorted_at: nowIso(), sorted_by: userId };
      });
      mutateRegistry((data) =>
        pushEvent(
          data,
          data.assets.find((x) => x.id === a.asset_id)!,
          'receipt_sorted',
          'Report marked as sorted',
          userId,
          { assignmentId: a.id },
          { assignment_id: a.id },
        ),
      );
      return HttpResponse.json(view(sorted));
    }),
  ),
];
