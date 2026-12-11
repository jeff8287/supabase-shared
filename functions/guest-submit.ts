// Takes rows that visitors send from jeff8287's sites without signing in, checks each one with Cloudflare
// Turnstile and saves it with the service role. Every project's Edge Function passes its own settings to
// guestSubmitHandler and serves the handler it returns (see README.md).
//
//   Deno.serve(guestSubmitHandler({ origins, hostnames, kinds }));
//
// The browser POSTs { kind, ...columns, turnstileToken }. The page renders its Turnstile widget with the
// action of that kind, so a token solved for another form or another site does not pass.

export interface SubmitKind {
  // Table the row goes into. Its check constraints and triggers reject whatever else is wrong with a row.
  table: string;
  // Columns a visitor may fill. Everything else in the request is ignored.
  columns: string[];
  // Action the page renders its Turnstile widget with, such as "beer-tasting".
  action: string;
  // Column that gets the user id of a signed-in visitor. The handler asks the auth server whose access
  // token the request carries, so a visitor cannot put someone else's id there. Guests leave it empty.
  userColumn?: string;
}

export interface SubmitSettings {
  // Site origins allowed to call the function. Local previews on localhost or 127.0.0.1 are always allowed.
  origins: string[];
  // Hostnames that Turnstile may report for the page where the visitor passed the check.
  hostnames: string[];
  // What the function accepts, by the kind name the request sends.
  kinds: Record<string, SubmitKind>;
  // Function secret that holds the Turnstile widget's secret key. Defaults to TURNSTILE_SECRET_KEY.
  secretName?: string;
}

const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export function guestSubmitHandler(settings: SubmitSettings): (request: Request) => Promise<Response> {
  const secretName = settings.secretName ?? 'TURNSTILE_SECRET_KEY';

  function corsHeaders(origin: string | null): Record<string, string> {
    const allowed = origin !== null && (settings.origins.includes(origin) || LOCAL_ORIGIN.test(origin));
    return {
      'Access-Control-Allow-Origin': allowed ? origin : settings.origins[0],
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'content-type, apikey, authorization, x-client-info',
      Vary: 'Origin',
    };
  }

  function reply(status: number, body: Record<string, unknown>, origin: string | null): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders(origin), 'Content-Type': 'application/json' },
    });
  }

  async function passedTurnstile(token: string, action: string, remoteIp: string | null): Promise<boolean> {
    const form = new FormData();
    form.append('secret', Deno.env.get(secretName) ?? '');
    form.append('response', token);
    if (remoteIp) form.append('remoteip', remoteIp);
    const response = await fetch(SITEVERIFY_URL, { method: 'POST', body: form });
    const result = await response.json();
    return result.success === true && result.action === action && settings.hostnames.includes(result.hostname);
  }

  // The id of the user whose access token the request carries, or null for a guest. Browsers that call
  // the function without a session send no token or the project's public key, and both come back null.
  async function signedInUserId(request: Request): Promise<string | null> {
    const authorization = request.headers.get('Authorization');
    if (!authorization?.startsWith('Bearer ')) return null;
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const response = await fetch(Deno.env.get('SUPABASE_URL') + '/auth/v1/user', {
      headers: { apikey: serviceKey, Authorization: authorization },
    });
    if (!response.ok) return null;
    const user = await response.json();
    return typeof user.id === 'string' ? user.id : null;
  }

  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get('Origin');
    if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(origin) });
    if (request.method !== 'POST') return reply(405, { error: 'method not allowed' }, origin);

    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return reply(400, { error: 'invalid JSON' }, origin);
    }
    const kindName = typeof body.kind === 'string' ? body.kind : '';
    if (!Object.hasOwn(settings.kinds, kindName)) return reply(400, { error: 'unknown kind' }, origin);
    const kind = settings.kinds[kindName];

    const token = typeof body.turnstileToken === 'string' ? body.turnstileToken : '';
    if (!token) return reply(400, { error: 'missing turnstile token' }, origin);
    const remoteIp = request.headers.get('cf-connecting-ip')
      ?? request.headers.get('x-forwarded-for')?.split(',')[0].trim()
      ?? null;
    if (!(await passedTurnstile(token, kind.action, remoteIp))) return reply(403, { error: 'human check failed' }, origin);

    const row: Record<string, unknown> = Object.fromEntries(
      kind.columns.filter((column) => column in body).map((column) => [column, body[column]]),
    );
    if (kind.userColumn) {
      const userId = await signedInUserId(request);
      if (userId) row[kind.userColumn] = userId;
    }
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const saved = await fetch(Deno.env.get('SUPABASE_URL') + '/rest/v1/' + kind.table, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        Authorization: 'Bearer ' + serviceKey,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify(row),
    });
    if (!saved.ok) {
      // Check constraints and triggers explain what was wrong with the row. Rate-limit triggers say "too many".
      const detail = await saved.json().catch(() => ({}));
      const status = String(detail.message ?? '').includes('too many') ? 429 : 400;
      return reply(status, { error: detail.message ?? 'saving failed' }, origin);
    }
    return reply(201, { ok: true }, origin);
  };
}
