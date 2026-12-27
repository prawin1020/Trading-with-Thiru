import * as z from 'zod';
import type { Problem } from '../screen/request.ts';

/** One thing that is wrong. A mistake in a query also has its position, what was expected and a suggestion. */
export type ApiError = Problem | { code: string; in?: string; message: string; suggestion?: string };

/** Ends a request with these errors. */
export class HttpError extends Error {
  readonly status: number;
  readonly errors: ApiError[];

  constructor(status: number, errors: ApiError[]) {
    super(errors[0]!.message);
    this.status = status;
    this.errors = errors;
  }
}

export function reply(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

/** Turns whatever a handler throws into {"errors": [...]} with a fitting status. */
export function endpoint<Params extends Record<string, string> = Record<never, string>>(handle: (request: Request, params: Params) => Promise<Response>) {
  return async (request: Request, context: { params: Promise<Params> }): Promise<Response> => {
    try {
      return await handle(request, await context.params);
    } catch (error) {
      if (error instanceof HttpError) return reply({ errors: error.errors }, error.status);
      // By name, because the web server can load the same class twice.
      if (error instanceof Error && error.name === 'NotReadyError') return reply({ errors: [{ code: 'NOT_READY', message: error.message }] }, 503);
      console.error(error);
      return reply({ errors: [{ code: 'INTERNAL', message: 'Something went wrong in the server. Its log has the details' }] }, 500);
    }
  };
}

const LONGEST_BODY = 100_000;

/** Reads a JSON body. The content type is required, because a foreign web page can send every other kind without being asked. */
export async function readBody<T extends z.ZodObject>(request: Request, schema: T): Promise<z.output<T>> {
  if (!/^application\/json\s*(;|$)/i.test(request.headers.get('content-type') ?? '')) {
    throw new HttpError(415, [{ code: 'INVALID_REQUEST', message: 'The body has to be JSON, with the header Content-Type: application/json' }]);
  }
  const text = await request.text();
  if (text.length > LONGEST_BODY) throw new HttpError(413, [{ code: 'INVALID_REQUEST', message: `The body has ${text.length} characters, and at most ${LONGEST_BODY} are allowed` }]);
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new HttpError(400, [{ code: 'INVALID_JSON', message: `The body is not valid JSON: ${(error as Error).message}` }]);
  }
  return check(schema, data);
}

/** Reads what follows the ? in the address. */
export function readSearch<T extends z.ZodObject>(request: Request, schema: T): z.output<T> {
  return check(schema, Object.fromEntries(new URL(request.url).searchParams));
}

function check<T extends z.ZodObject>(schema: T, data: unknown): z.output<T> {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  throw new HttpError(400, result.error.issues.flatMap((issue): ApiError[] => {
    const place = issue.path.map((part, i) => (typeof part === 'number' ? `[${part}]` : `${i > 0 ? '.' : ''}${String(part)}`)).join('');
    if (issue.code !== 'unrecognized_keys') return [{ code: 'INVALID_REQUEST', ...(place && { in: place }), message: issue.message }];
    return issue.keys.map((key) => ({ code: 'INVALID_REQUEST', in: place ? `${place}.${key}` : key, message: `Unknown name "${key}"${place ? '' : `. Known: ${Object.keys(schema.shape).join(', ')}`}` }));
  }));
}
