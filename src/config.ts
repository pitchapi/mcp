/** Configuration errors are fatal: the process cannot do useful work without a key. */
export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

export interface Config {
  /** `pk_live_…` or `pk_test_…`. Never logged, never echoed into a tool result. */
  readonly apiKey: string;
  /** No trailing slash. */
  readonly baseUrl: string;
}

export const DEFAULT_BASE_URL = 'https://api.pitchapi.dev';

/**
 * Reads the environment. `PITCHAPI_BASE_URL` exists so the end-to-end test can
 * point the real binary at a local fixture server; it is not a user-facing
 * option, so nothing here validates it beyond trimming a trailing slash.
 */
export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const apiKey = (env.PITCHAPI_API_KEY ?? '').trim();
  if (apiKey === '') {
    throw new ConfigError(
      'PITCHAPI_API_KEY is not set. Create a key at https://pitchapi.dev/get-api-key and put it in the ' +
        'server configuration, for example "env": { "PITCHAPI_API_KEY": "pk_live_…" }.',
    );
  }
  if (!/^pk_(live|test)_/.test(apiKey)) {
    // The prefix is stripped before the hash is looked up, so a key without one
    // can never authenticate. Say so here rather than as a 401 from the API.
    throw new ConfigError(
      'PITCHAPI_API_KEY does not look like a PitchAPI key: it must start with "pk_live_" or "pk_test_".',
    );
  }

  const configured = (env.PITCHAPI_BASE_URL ?? '').trim();
  const baseUrl = (configured === '' ? DEFAULT_BASE_URL : configured).replace(/\/+$/, '');

  return { apiKey, baseUrl };
}
