#!/usr/bin/env node
/**
 * The executable. Nothing above this line may write to stdout — line 1 is the
 * shebang, and every byte after it that is not an MCP message poisons the wire.
 *
 * Shutdown: EOF on stdin is the signal. The SDK's stdio transport closes
 * itself when the client's pipe ends, and the process exits once no keep-alive
 * handle is left. `process.exit()` here would truncate a response the client
 * is still reading, so there isn't one — not in an exit handler, not on a
 * signal. SIGINT and SIGTERM are left to Node's default disposition, which is
 * to terminate, which is what a supervisor wants.
 */

import { serveStdio } from '@modelcontextprotocol/server/stdio';

import { ApiClient } from './client.js';
import { ConfigError, readConfig } from './config.js';
import type { Config } from './config.js';
import { createServer } from './server.js';

function main(): void {
  let config: Config;
  try {
    config = readConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      // stderr, because stdout is the protocol stream.
      process.stderr.write(`pitchapi-mcp: ${err.message}\n`);
      process.exitCode = 1;
      return;
    }
    throw err;
  }

  const api = new ApiClient({ apiKey: config.apiKey, baseUrl: config.baseUrl });

  serveStdio(() => createServer(api), {
    onerror: (error) => {
      process.stderr.write(`pitchapi-mcp: ${error.message}\n`);
    },
  });
}

main();
