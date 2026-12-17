import { Injectable, type ArgumentMetadata, type PipeTransform } from '@nestjs/common';
import type { ZodError, ZodType, z } from 'zod';
import { ApiProblem, type FieldError } from './problem.js';

/** Where the validated value comes from; decides the error `pointer` format and the status. */
export type ValidationSource = 'body' | 'query' | 'params';

const escapePointer = (segment: string) => segment.replace(/~/g, '~0').replace(/\//g, '~1');

/** zod issue code -> the stable `code` of a FieldError (`pattern` for regex failures, like the API contract). */
function fieldCode(issue: ZodError['issues'][number]): string {
  if (issue.code === 'invalid_format') {
    return (issue as { format?: string }).format === 'regex' ? 'pattern' : 'format';
  }
  return issue.code;
}

/**
 * Maps a ZodError to `errors[]`: JSON pointers into the body (`/asset_tag`, `/items/0/qty`),
 * `query:<name>` for query parameters and `path:<name>` for path parameters (pointer = first path
 * segment only, so nested query objects still point at the parameter the client sent).
 */
export function fieldErrorsFromZod(
  error: ZodError,
  source: ValidationSource,
  name?: string,
): FieldError[] {
  return error.issues.map((issue) => {
    // a pipe bound to one parameter (`@Param('id', pipe)`) validates a bare value: its issues have no
    // path, so the parameter's own name is the pointer (AT-016: "path:" named nothing)
    const path = issue.path.length > 0 ? issue.path.map(String) : name ? [name] : [];
    let pointer: string;
    if (source === 'body') pointer = path.length ? `/${path.map(escapePointer).join('/')}` : '/';
    else if (source === 'query') pointer = `query:${path[0] ?? ''}`;
    else pointer = `path:${path[0] ?? ''}`;
    return { pointer, message: issue.message, code: fieldCode(issue) };
  });
}

/**
 * Where a value holds a string with the NUL character (U+0000), as paths. PostgreSQL cannot store it in `text` or
 * `jsonb` (`22021 invalid byte sequence`), so such input is refused before any schema or handler sees it (DAST,
 * AUDIT B.119: `PUT /v1/plan/billing-details` answered 500). At most 20 paths, never deeper than 32 levels.
 */
export function nulCharacterPaths(value: unknown): string[][] {
  const found: string[][] = [];
  const walk = (v: unknown, path: string[]) => {
    if (found.length >= 20 || path.length > 32) return;
    if (typeof v === 'string') {
      if (v.includes('\u0000')) found.push(path);
    } else if (Array.isArray(v)) {
      v.forEach((item, i) => walk(item, [...path, String(i)]));
    } else if (v !== null && typeof v === 'object') {
      for (const [k, item] of Object.entries(v)) {
        if (k.includes('\u0000')) found.push([...path, k]);
        else walk(item, [...path, k]);
      }
    }
  };
  walk(value, []);
  return found;
}

function fieldErrorsFromNul(
  paths: string[][],
  source: ValidationSource,
  name?: string,
): FieldError[] {
  return paths.map((p) => {
    const path = p.length > 0 ? p : name ? [name] : [];
    const pointer =
      source === 'body'
        ? path.length
          ? `/${path.map(escapePointer).join('/')}`
          : '/'
        : `${source === 'query' ? 'query' : 'path'}:${path[0] ?? ''}`;
    return { pointer, message: 'Must not contain the NUL character.', code: 'invalid' };
  });
}

/**
 * Validates one controller input against a zod schema and hands the parsed (coerced, defaulted,
 * stripped) value to the handler:
 *
 *   @Post() create(@Body(new ZodValidationPipe(createAssetSchema)) dto: CreateAsset) { ... }
 *   @Get()  list(@Query(new ZodValidationPipe(listQuerySchema, 'query')) q: ListQuery) { ... }
 *
 * A body that fails is `422 validation` with `errors[]`; a malformed query or path parameter is
 * `400 bad-request` with the same `errors[]` (openapi: `BadRequest` vs `Unprocessable`).
 */
@Injectable()
export class ZodValidationPipe<S extends ZodType> implements PipeTransform<unknown, z.output<S>> {
  constructor(
    private readonly schema: S,
    private readonly source: ValidationSource = 'body',
  ) {}

  transform(value: unknown, metadata?: ArgumentMetadata): z.output<S> {
    const nul = nulCharacterPaths(value);
    const result = nul.length > 0 ? null : this.schema.safeParse(value);
    if (result?.success) return result.data;
    const errors = result
      ? fieldErrorsFromZod(result.error, this.source, metadata?.data)
      : fieldErrorsFromNul(nul, this.source, metadata?.data);
    if (this.source === 'body') {
      throw new ApiProblem({
        code: 'validation',
        detail: `The request body failed validation (${errors.length} problem${errors.length === 1 ? '' : 's'}).`,
        errors,
      });
    }
    const first = errors[0];
    throw new ApiProblem({
      code: 'bad-request',
      detail: first
        ? `${this.source === 'query' ? 'Query' : 'Path'} parameter "${first.pointer.split(':')[1]}": ${first.message}`
        : 'Invalid parameters.',
      errors,
    });
  }
}
