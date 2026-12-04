import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { TestContext } from 'node:test';
import { createApp } from '../../src/app.ts';

export async function startApp(t: TestContext, options: Parameters<typeof createApp>[0]) {
  const server = createApp(options);
  server.listen(0, '127.0.0.1');
  t.after(() => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  const request = (path: string, init?: RequestInit) => fetch(`${origin}${path}`, init);

  async function visit() {
    const response = await request('/');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /^text\/html\b/i);
    const cookie = response.headers.get('set-cookie');
    assert(cookie, 'opening the reader must set a session cookie');
    assert.match(cookie, /;\s*HttpOnly(?:;|$)/i);
    assert.match(cookie, /;\s*SameSite=(?:Strict|Lax)(?:;|$)/i);
    return { cookie: cookie.split(';', 1)[0], html: await response.text() };
  }

  function post(path: string, body: unknown, cookie?: string) {
    const headers = new Headers({ Origin: origin, 'Content-Type': 'application/json' });
    if (cookie) headers.set('Cookie', cookie);
    return request(path, { method: 'POST', headers, body: JSON.stringify(body) });
  }

  return { origin, request, visit, post };
}

export async function readJson(response: Response, status: number) {
  assert.equal(response.status, status);
  assert.match(response.headers.get('content-type') ?? '', /^application\/json\b/i);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return response.json();
}
