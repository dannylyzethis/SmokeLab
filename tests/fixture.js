import { expect, test as base } from '@playwright/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import Ajv from 'ajv';
import { parse } from 'yaml';

const root = resolve(import.meta.dirname, '..');
const binary = process.env.SMOKELAB_BIN || join(root, 'backend/target/debug/smokelab');
const spec = parse(readFileSync(join(root, 'docs/openapi.yaml'), 'utf8'));
const ajv = new Ajv({ strictSchema: false });
const validators = new Map();

function checkResponse(path, method, status, data) {
  const route = path.split('?')[0]
    .replace(/^\/batches\/[^/]+/, '/batches/{id}')
    .replace(/\/phases\/[^/]+$/, '/phases/{phaseId}')
    .replace(/^\/recipes\/[^/]+/, '/recipes/{id}')
    .replace(/\/versions\/[^/]+$/, '/versions/{versionId}');
  const schema = spec.paths[route][method.toLowerCase()].responses[status]
    .content['application/json'].schema;
  if (!validators.has(schema)) {
    validators.set(schema, ajv.compile({ components: spec.components, ...schema }));
  }
  const validate = validators.get(schema);
  if (!validate(data)) throw new Error(path + ': ' + ajv.errorsText(validate.errors));
}

async function freePort() {
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  return port;
}

export const test = base.extend({
  app: async ({ request }, use) => {
    if (!existsSync(binary)) throw new Error('Set SMOKELAB_BIN to the built server executable');
    const port = await freePort();
    const url = 'http://127.0.0.1:' + port;
    const dir = mkdtempSync(join(tmpdir(), 'smokelab-'));
    const db = join(dir, 'test.sqlite');
    let child;

    async function call(path, method = 'GET', data, expected = method === 'POST' ? 201 : 200) {
      const res = await request.fetch(url + '/api/v1' + path, { method, data });
      expect([expected].flat(), await res.text()).toContain(res.status());
      expect(res.headers()['content-type']).toContain('application/json');
      const body = await res.json();
      checkResponse(path, method, res.status(), body);
      return body;
    }

    async function stop() {
      if (child?.pid && child.exitCode === null && child.signalCode === null) {
        child.kill();
        await once(child, 'exit');
      }
    }

    async function restart() {
      await stop();
      child = spawn(binary, [], {
        cwd: root,
        stdio: 'inherit',
        env: { ...process.env, PORT: String(port), DATABASE_URL: 'sqlite://' + db },
      });
      await once(child, 'spawn');
      for (let i = 0; i < 100; i++) {
        if (child.exitCode !== null) throw new Error('SmokeLab exited during startup');
        if (existsSync(db) && await fetch(url + '/api/v1/health').catch(() => false)) {
          await call('/health');
          return;
        }
        await sleep(50);
      }
      throw new Error('SmokeLab did not start with temporary database');
    }

    function inspect(fn) {
      const connection = new DatabaseSync(db);
      try {
        return fn(connection);
      } finally {
        connection.close();
      }
    }

    try {
      await restart();
      await use({ url, call, restart, inspect });
      inspect(db => expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]));
    } finally {
      await stop();
      rmSync(dir, { recursive: true, force: true });
    }
  },
});

export { expect };
