/**
 * The version sent as this server's name in `Implementation.version` and in
 * the `User-Agent` of every API request. A test asserts it matches
 * package.json, because npm publishes `package.json` and the wire is built
 * from this constant — a mismatch makes agent traffic unattributable.
 */
export const VERSION = '0.1.0';

/** The name every outbound request is attributed to in the API's logs. */
export const USER_AGENT = `pitchapi-mcp/${VERSION}`;
