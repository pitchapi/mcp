import { ApiError } from './errors.js';
import { DEFAULT_BASE_URL } from './config.js';
import { USER_AGENT } from './version.js';

/** Query values are strings already: the API's parameters are all scalars. */
export type QueryParams = Record<string, string | undefined>;

export interface ApiClientOptions {
  readonly apiKey: string;
  readonly baseUrl?: string;
  /** Injected by tests. Defaults to the global `fetch`. */
  readonly fetch?: typeof globalThis.fetch;
  /** Backoff before the single retry on a 500. Tests set 0. */
  readonly retryDelayMs?: number;
  /** Per-attempt timeout. The API's own handlers are far inside this. */
  readonly timeoutMs?: number;
}

interface ErrorEnvelope {
  error?: { code?: unknown; message?: unknown };
}

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_RETRY_DELAY_MS = 750;

/**
 * The whole HTTP surface this server needs: twelve paths, one key, one retry.
 *
 * Deliberately not built on the published `pitchapi` TypeScript SDK. That SDK
 * models the entire API; this server reads twelve routes and reshapes every
 * response for a context window, so sharing the client would couple an MCP
 * release to an SDK release and buy nothing.
 */
export class ApiClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly doFetch: typeof globalThis.fetch;
  private readonly retryDelayMs: number;
  private readonly timeoutMs: number;

  constructor(options: ApiClientOptions) {
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.doFetch = options.fetch ?? globalThis.fetch;
    this.retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  /**
   * `GET path`, unwrapping the `{"data": …}` envelope.
   *
   * The key travels as `X-API-KEY` and only as a header. A `?api_key=` would
   * land in the API's access log, which records the full request URI — that is
   * why the live streaming route accepts the header alone, and the same rule
   * applies here.
   */
  async get<T>(path: string, query: QueryParams = {}): Promise<T> {
    const url = this.buildUrl(path, query);
    let lastError: unknown;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt > 0) {
        await sleep(this.retryDelayMs);
      }
      try {
        return await this.attempt<T>(url);
      } catch (err) {
        lastError = err;
        // One retry, and only for a 500: every other failure is either the
        // caller's fault (400/404) or an answer in itself (429, 403).
        if (!(err instanceof ApiError) || err.code !== 'INTERNAL_SERVER_ERROR') {
          throw err;
        }
      }
    }
    throw lastError;
  }

  private async attempt<T>(url: string): Promise<T> {
    let response: Response;
    try {
      response = await this.doFetch(url, {
        method: 'GET',
        headers: {
          'X-API-KEY': this.apiKey,
          Accept: 'application/json',
          'User-Agent': USER_AGENT,
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        throw new ApiError('TIMEOUT', err.message, 0);
      }
      throw new ApiError('NETWORK', err instanceof Error ? err.message : String(err), 0);
    }

    const body = await this.readBody(response);
    const retryAfter = response.headers.get('retry-after') ?? undefined;

    if (!response.ok) {
      const code = typeof body.error?.code === 'string' ? body.error.code : 'MALFORMED_RESPONSE';
      const message = typeof body.error?.message === 'string' ? body.error.message : response.statusText;
      throw new ApiError(code, message, response.status, retryAfter);
    }

    if (body.error !== undefined) {
      const code = typeof body.error.code === 'string' ? body.error.code : 'MALFORMED_RESPONSE';
      const message = typeof body.error.message === 'string' ? body.error.message : '';
      throw new ApiError(code, message, response.status);
    }

    const data = (body as { data?: unknown }).data;
    if (data === undefined) {
      throw new ApiError('MALFORMED_RESPONSE', `no data field in the response from ${url}`, response.status);
    }
    return data as T;
  }

  private async readBody(response: Response): Promise<ErrorEnvelope> {
    const text = await response.text();
    if (text === '') {
      if (response.ok) {
        throw new ApiError('MALFORMED_RESPONSE', 'empty response body', response.status);
      }
      return {};
    }
    try {
      return JSON.parse(text) as ErrorEnvelope;
    } catch {
      throw new ApiError(
        'MALFORMED_RESPONSE',
        `the response was not JSON (HTTP ${String(response.status)})`,
        response.status,
      );
    }
  }

  private buildUrl(path: string, query: QueryParams): string {
    const url = new URL(`${this.baseUrl}${path}`);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') {
        url.searchParams.set(key, value);
      }
    }
    return url.toString();
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
