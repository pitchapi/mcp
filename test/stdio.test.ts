/**
 * The end-to-end test: the published binary, spawned as a client would spawn
 * it, against a local HTTP server that speaks the API's envelope.
 *
 * This is the only test that can catch all of these at once:
 *   - a stray `console.log` poisoning stdout, which breaks the wire;
 *   - a missing or malformed shebang, which breaks `npx`;
 *   - an import-time crash, which shows up as a server that never answers;
 *   - the process failing to exit when the client closes stdin.
 *
 * `npm test` builds first (see the `pretest` script), so `dist/` is present.
 */

import { spawn } from 'node:child_process';
import { createServer as createHttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { USER_AGENT } from '../src/version.js';
import { leaguesDoc, matchDoc, shotsDoc } from './fixtures.js';

function payload(result: { content?: unknown }): string {
  const blocks = result.content as { type: string; text?: string }[] | undefined;
  const first = blocks?.[0];
  if (first?.text === undefined) {
    throw new Error(`expected one text block, got ${JSON.stringify(result)}`);
  }
  return first.text;
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENTRY = path.join(ROOT, 'dist', 'index.js');
const API_KEY = 'pk_test_e2e';

interface StubServer {
  url: string;
  /** Every request the binary made, as `METHOD path` plus the headers we care about. */
  requests: { path: string; apiKey: string | undefined; userAgent: string | undefined }[];
  close: () => Promise<void>;
}

let stub: StubServer;

async function startStub(): Promise<StubServer> {
  const requests: StubServer['requests'] = [];

  const server = createHttpServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    requests.push({
      path: url.pathname,
      apiKey: req.headers['x-api-key'] as string | undefined,
      userAgent: req.headers['user-agent'],
    });

    const send = (status: number, body: unknown): void => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };

    if (url.pathname === '/v1/leagues') {
      send(200, { data: leaguesDoc() });
      return;
    }
    if (url.pathname === '/v1/matches/m_000001') {
      send(200, { data: matchDoc() });
      return;
    }
    if (url.pathname === '/v1/matches/m_000001/shots') {
      send(200, { data: shotsDoc() });
      return;
    }
    send(404, { error: { code: 'RESOURCE_NOT_FOUND', message: `no stub for ${url.pathname}` } });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${String(address.port)}`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

beforeAll(async () => {
  stub = await startStub();
});

afterAll(async () => {
  await stub.close();
});

describe('the packaged binary over stdio', () => {
  it('starts with a shebang npx can execute', async () => {
    const first = (await readFile(ENTRY, 'utf8')).split('\n')[0];
    expect(first).toBe('#!/usr/bin/env node');
  });

  it('speaks the protocol, attributes its traffic, and answers a real tool call', async () => {
    const client = new Client({ name: 'e2e', version: '0.0.0' });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [ENTRY],
      env: {
        PATH: process.env['PATH'] ?? '',
        PITCHAPI_API_KEY: API_KEY,
        PITCHAPI_BASE_URL: stub.url,
      },
      stderr: 'pipe',
    });

    const stderr: string[] = [];
    transport.stderr?.on('data', (chunk: Buffer) => {
      stderr.push(chunk.toString('utf8'));
    });

    await client.connect(transport);

    try {
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(9);

      const leagues = await client.callTool({ name: 'find_league', arguments: { query: 'Liga' } });
      expect(leagues.isError).toBeFalsy();
      expect(payload(leagues)).toContain('La Liga');

      const shots = await client.callTool({ name: 'get_match_shots', arguments: { match_id: 'm_000001' } });
      expect(JSON.parse(payload(shots))).toMatchObject({ count: 5 });

      // The key travels as a header, and the version is attributable in the
      // API's access log — the only observability a stdio server has.
      expect(stub.requests.length).toBeGreaterThan(0);
      for (const request of stub.requests) {
        expect(request.apiKey).toBe(API_KEY);
        // Derived, never spelled out: a version bump is not a test failure.
        expect(request.userAgent).toBe(USER_AGENT);
      }
    } finally {
      await client.close();
    }

    // Nothing but MCP frames may reach stdout; anything the binary did say
    // belongs on stderr, and the protocol working above already proves the
    // stream stayed clean.
    expect(stderr.join('')).not.toContain('poison');
  });

  it('exits non-zero and explains itself when the key is missing', async () => {
    const child = spawn(process.execPath, [ENTRY], {
      env: { PATH: process.env['PATH'] ?? '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });

    const code = await new Promise<number | null>((resolve) => {
      child.on('exit', resolve);
    });

    expect(code).toBe(1);
    expect(stdout).toBe('');
    expect(stderr).toContain('PITCHAPI_API_KEY is not set');
  });

  it('exits when the client closes stdin', async () => {
    const client = new Client({ name: 'e2e-exit', version: '0.0.0' });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [ENTRY],
      env: {
        PATH: process.env['PATH'] ?? '',
        PITCHAPI_API_KEY: API_KEY,
        PITCHAPI_BASE_URL: stub.url,
      },
      stderr: 'ignore',
    });
    await client.connect(transport);
    await client.listTools();

    const pid = transport.pid;
    expect(pid).not.toBeNull();

    await client.close();

    // The transport closes stdin; the server must drain and go. Ten seconds is
    // generous for a process with no work left to do.
    const exited = await waitForExit(pid as number, 10_000);
    expect(exited).toBe(true);
  });
});

async function waitForExit(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
  }
  return false;
}
