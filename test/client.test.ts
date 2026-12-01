import { describe, expect, it } from 'vitest';

import { ApiClient } from '../src/client.js';
import { ApiError, describeError } from '../src/errors.js';

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;

function stub(handler: Handler): { fetch: typeof globalThis.fetch; calls: { url: string; init: RequestInit }[] } {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init: init ?? {} });
    return handler(url, init ?? {});
  }) as typeof globalThis.fetch;
  return { fetch: fetchImpl, calls };
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function client(handler: Handler, baseUrl = 'https://api.example.test') {
  const s = stub(handler);
  const api = new ApiClient({
    apiKey: 'pk_test_abc',
    baseUrl,
    fetch: s.fetch,
    retryDelayMs: 0,
  });
  return { api, calls: s.calls };
}

describe('ApiClient', () => {
  it('unwraps the data envelope', async () => {
    const { api } = client(() => json({ data: { ok: true } }));
    await expect(api.get('/v1/leagues')).resolves.toEqual({ ok: true });
  });

  it('sends the key as a header and never in the query string', async () => {
    const { api, calls } = client(() => json({ data: [] }));
    await api.get('/v1/leagues/1/matches', { season: '2025/2026', status: undefined });

    const call = calls[0];
    expect(call?.url).toBe('https://api.example.test/v1/leagues/1/matches?season=2025%2F2026');
    expect(call?.url).not.toContain('pk_test_abc');
    const headers = call?.init.headers as Record<string, string>;
    expect(headers['X-API-KEY']).toBe('pk_test_abc');
    expect(headers['User-Agent']).toMatch(/^pitchapi-mcp\/\d+\.\d+\.\d+$/);
  });

  it('maps an error envelope to an ApiError with the API code', async () => {
    const { api } = client(() => json({ error: { code: 'RESOURCE_NOT_FOUND', message: 'match not found' } }, 404));
    await expect(api.get('/v1/matches/m_000000')).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
      status: 404,
      message: 'match not found',
    });
  });

  it('captures Retry-After on a 429', async () => {
    const { api } = client(() =>
      json({ error: { code: 'RATE_LIMIT_EXCEEDED', message: 'rate limit exceeded' } }, 429, { 'retry-after': '12' }),
    );
    await expect(api.get('/v1/leagues')).rejects.toMatchObject({
      code: 'RATE_LIMIT_EXCEEDED',
      retryAfter: '12',
    });
  });

  it('retries a 500 exactly once, then gives up', async () => {
    let n = 0;
    const { api, calls } = client(() => {
      n += 1;
      return json({ error: { code: 'INTERNAL_SERVER_ERROR', message: 'database error' } }, 500);
    });
    await expect(api.get('/v1/leagues')).rejects.toMatchObject({ code: 'INTERNAL_SERVER_ERROR' });
    expect(n).toBe(2);
    expect(calls).toHaveLength(2);
  });

  it('does not retry anything but a 500', async () => {
    let n = 0;
    const { api } = client(() => {
      n += 1;
      return json({ error: { code: 'PLAN_UPGRADE_REQUIRED', message: 'season 2019/2020' } }, 403);
    });
    await expect(api.get('/v1/leagues/1/matches')).rejects.toMatchObject({ code: 'PLAN_UPGRADE_REQUIRED' });
    expect(n).toBe(1);
  });

  it('recovers when the retry succeeds', async () => {
    let n = 0;
    const { api } = client(() => {
      n += 1;
      return n === 1
        ? json({ error: { code: 'INTERNAL_SERVER_ERROR', message: 'database error' } }, 500)
        : json({ data: { recovered: true } });
    });
    await expect(api.get('/v1/leagues')).resolves.toEqual({ recovered: true });
  });

  it('turns a network failure into a NETWORK ApiError rather than a bare TypeError', async () => {
    const { api } = client(() => {
      throw new TypeError('fetch failed');
    });
    await expect(api.get('/v1/leagues')).rejects.toMatchObject({ code: 'NETWORK' });
  });

  it('turns a timeout into a TIMEOUT ApiError', async () => {
    const { api } = client(() => {
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'TimeoutError';
      throw err;
    });
    await expect(api.get('/v1/leagues')).rejects.toMatchObject({ code: 'TIMEOUT' });
  });

  it('refuses a 200 that is not an envelope', async () => {
    const { api } = client(() => new Response('<html>oops</html>', { status: 200 }));
    await expect(api.get('/v1/leagues')).rejects.toMatchObject({ code: 'MALFORMED_RESPONSE' });
  });

  it('strips a trailing slash from the base url', async () => {
    const { api, calls } = client(() => json({ data: 1 }), 'https://api.example.test/');
    await api.get('/v1/leagues');
    expect(calls[0]?.url).toBe('https://api.example.test/v1/leagues');
  });
});

describe('describeError', () => {
  const codes: [string, number][] = [
    ['ANALYTICS_UNAVAILABLE', 404],
    ['HALVES_UNAVAILABLE', 404],
    ['RESOURCE_NOT_FOUND', 404],
    ['PLAN_UPGRADE_REQUIRED', 403],
    ['UNAUTHORIZED', 401],
    ['SUBSCRIPTION_SUSPENDED', 403],
    ['INVALID_PARAMETER', 400],
    ['RATE_LIMIT_EXCEEDED', 429],
    ['DAILY_QUOTA_EXCEEDED', 429],
    ['LIVE_UNAVAILABLE', 503],
    ['INTERNAL_SERVER_ERROR', 500],
    ['NETWORK', 0],
    ['TIMEOUT', 0],
    ['MALFORMED_RESPONSE', 200],
  ];

  it.each(codes)('names a fix for %s', (code, status) => {
    const message = describeError(new ApiError(code, 'upstream said so', status));
    expect(message.length).toBeGreaterThan(40);
    // Every message is a sentence the model can act on, not a code on its own.
    expect(message).not.toBe(code);
  });

  it('keeps the plan message, which names the refused season', () => {
    const message = describeError(
      new ApiError('PLAN_UPGRADE_REQUIRED', 'season 2019/2020 is not included; 2025/2026 and later are', 403),
    );
    expect(message).toContain('2019/2020');
    expect(message).toContain('Retrying will not help');
  });

  it('passes through the MCP feature refusal without inventing a season', () => {
    // The gate answers this for a free key on any route, and the old mapping
    // appended "free keys read the current season…", which was simply wrong.
    const message = describeError(
      new ApiError(
        'PLAN_UPGRADE_REQUIRED',
        'the MCP server is included in the Pro and Data plans — see https://pitchapi.dev/pricing',
        403,
      ),
    );
    expect(message).toContain('Pro and Data');
    expect(message).not.toContain('season');
  });

  it('tells the model to wait for a rate limit, with the header value when present', () => {
    expect(describeError(new ApiError('RATE_LIMIT_EXCEEDED', 'slow down', 429, '30'))).toContain('30 seconds');
  });

  it('tells the user to set the key on a 401', () => {
    expect(describeError(new ApiError('UNAUTHORIZED', 'invalid key', 401))).toContain('PITCHAPI_API_KEY');
  });

  it('says analytics is unavailable, not that the match is missing', () => {
    const message = describeError(new ApiError('ANALYTICS_UNAVAILABLE', 'not rated', 404));
    expect(message).toContain('never rated');
    expect(message).toContain('scoreline');
  });

  it('falls back to code and message for a code it does not know', () => {
    expect(describeError(new ApiError('SOMETHING_NEW', 'new failure', 418))).toContain('SOMETHING_NEW');
  });

  it('handles a thrown value that is not an ApiError', () => {
    expect(describeError(new Error('boom'))).toBe('Error: boom');
    expect(describeError('a string')).toBe('a string');
  });
});
