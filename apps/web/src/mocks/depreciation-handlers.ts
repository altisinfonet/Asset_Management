import { http, HttpResponse, type HttpHandler } from 'msw';
import { depreciationOf } from './depreciation';
import { problem, requireSession } from './http';
import { registry } from './registry-state';
import { inScope } from './scope';

/** Mock handler of `GET /v1/assets/{id}/depreciation` (M5-RPT-04, ED-72). */
export const depreciationHandlers: HttpHandler[] = [
  http.get('/v1/assets/:id/depreciation', ({ request, params }) => {
    const guard = requireSession(request, { permission: 'asset:read' });
    if (!guard.ok) return guard.response;
    const data = registry();
    const asset = data.assets.find((a) => a.id === params.id);
    // the scope of `GET /v1/assets/{id}`: an asset outside it does not exist for the caller
    if (!asset || !inScope(guard.user.locationScope, asset.location_id)) {
      return problem(404, 'not-found', 'Not found');
    }
    return HttpResponse.json(depreciationOf(asset, data.models));
  }),
];
