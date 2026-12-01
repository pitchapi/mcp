/**
 * Every failure this server can report, turned into something a model can act
 * on. Two rules hold throughout:
 *
 * 1. A message names the fix, not just the fault. "404" tells a model to retry
 *    with the same id; "no such match id, ids look like m_ab12CD" tells it what
 *    to do instead.
 * 2. A 429 is never surfaced as a transport error. Several MCP clients treat a
 *    failed transport as a dead server and stop calling tools for the rest of
 *    the session, which turns one rate-limit hit into a silent outage.
 */

/** An error envelope from the API, or a transport failure carrying the same shape. */
export class ApiError extends Error {
  override readonly name = 'ApiError';
  /** The API's `error.code`, or a synthetic one of ours (`NETWORK`, `TIMEOUT`, …). */
  readonly code: string;
  /** HTTP status, or 0 for a response that never arrived. */
  readonly status: number;
  /** Raw `Retry-After` header, when the API sent one. */
  readonly retryAfter?: string;

  constructor(code: string, message: string, status: number, retryAfter?: string) {
    super(message);
    this.code = code;
    this.status = status;
    if (retryAfter !== undefined) {
      this.retryAfter = retryAfter;
    }
  }
}

const ID_SHAPE =
  'Ids are opaque tokens of a prefix and exactly six base62 characters: `m_` match, `l_` league, `t_` team, ' +
  '`p_` player, `s_` shot — for example `m_0aB3xZ`. Get a real one from find_league or list_matches.';

function describeCode(err: ApiError): string | undefined {
  switch (err.code) {
    case 'ANALYTICS_UNAVAILABLE':
      return (
        'This match exists but was never rated, so it has no advanced analytics. ' +
        'The scoreline, shots and team stats are still available — ask for those instead of retrying.'
      );
    case 'HALVES_UNAVAILABLE':
      return 'No archived event feed exists for this match, so per-half player stats cannot be counted.';
    case 'RESOURCE_NOT_FOUND':
      return `No such resource. ${ID_SHAPE}`;
    case 'PLAN_UPGRADE_REQUIRED':
      // The API's own message is the useful one and is already specific: it
      // names the season the key cannot read, or the feature it does not
      // include, and links to the plans. Repeating our guess at the reason here
      // once told a free key its season was at fault when MCP was.
      return (
        (err.message === '' ? 'The key’s plan does not cover this request.' : `${err.message}.`) +
        ' Retrying will not help: the plan has to change.'
      );
    case 'UNAUTHORIZED':
      return (
        'The API rejected the key. Set PITCHAPI_API_KEY to a key from https://pitchapi.dev/get-api-key and ' +
        'restart the server — this cannot be fixed from a tool call.'
      );
    case 'SUBSCRIPTION_SUSPENDED':
      return 'The key is valid but its subscription is suspended. That is a billing state, not a bad request.';
    case 'INVALID_PARAMETER':
      return `The API rejected an argument: ${err.message}. Check the argument that came from this call, not the id format.`;
    case 'RATE_LIMIT_EXCEEDED': {
      const wait = err.retryAfter === undefined ? '' : ` Wait ${err.retryAfter} seconds.`;
      return `Rate limit hit (per-minute allowance).${wait} Retry once, then tell the user rather than looping.`;
    }
    case 'DAILY_QUOTA_EXCEEDED':
      return (
        'The free plan’s daily quota is exhausted; it resets at 00:00 UTC. Retrying today will not help — ' +
        'narrow the question or buy a plan.'
      );
    case 'LIVE_UNAVAILABLE':
      return 'Live data is not enabled on this deployment, so no live snapshot can be fetched for any match.';
    case 'INTERNAL_SERVER_ERROR':
      return 'The API failed twice in a row. Retry once later; if it persists, the fault is upstream.';
    case 'NETWORK':
      return `Could not reach the API: ${err.message}. Check that the machine running this server has outbound HTTPS.`;
    case 'TIMEOUT':
      return 'The API did not answer within 20 seconds. Retry once; a live match under load is the usual cause.';
    case 'MALFORMED_RESPONSE':
      return 'The API returned something that is not a PitchAPI envelope. Retry once, then report it.';
    default:
      return undefined;
  }
}

/**
 * Renders any thrown value as a single actionable sentence. Used for the text
 * of an `isError` result, so it is the whole message the model sees.
 */
export function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    const described = describeCode(err);
    if (described !== undefined) {
      return described;
    }
    const status = err.status === 0 ? '' : ` (HTTP ${err.status})`;
    return `${err.code}${status}: ${err.message}`;
  }
  if (err instanceof Error) {
    return `${err.name}: ${err.message}`;
  }
  return String(err);
}
