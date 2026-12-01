import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { USER_AGENT, VERSION } from '../src/version.js';

/**
 * The wire version and the published version have to be the same number: the
 * API's access log is the only observability a stdio server has, and a
 * `User-Agent` that disagrees with the package makes agent traffic
 * unattributable after the first release.
 */
describe('version', () => {
  it('matches package.json', async () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')) as { version: string };
    expect(VERSION).toBe(manifest.version);
    expect(USER_AGENT).toBe(`pitchapi-mcp/${manifest.version}`);
  });
});
