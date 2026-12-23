import { z } from 'zod';
import { PluginError } from './contract.ts';
import type { Secret, Vault, VaultConfig } from './ports.ts';

const token = z.string().regex(/^[!-~]{1,8192}$/);
const credential = z.strictObject({
  value: token, refreshToken: token.optional(), expiresAt: z.int().positive().optional(),
  scopes: z.array(z.string().min(1).max(256)).max(100).optional(),
});

// One immutable KV v2 path per revision. Deleting metadata destroys all versions.
export function createVault(config: VaultConfig): Vault {
  const { origin, mount, token: access } = config;
  if (new URL(origin).origin !== origin || !origin.startsWith('https://') ||
    !/^[a-zA-Z0-9_-]+$/.test(mount) || !token.safeParse(access).success) {
    throw new Error('Invalid Commerce Vault settings');
  }

  async function send(method: 'GET' | 'POST' | 'DELETE', path: string, secret?: Secret) {
    try {
      if (!z.uuidv4().safeParse(path).success) throw new PluginError('invalid_input');
      const endpoint = method === 'DELETE' ? 'metadata' : 'data';
      const response = await (config.fetch ?? fetch)(`${origin}/v1/${mount}/${endpoint}/${path}`, {
        method, redirect: 'error', signal: AbortSignal.timeout(5000),
        headers: { 'X-Vault-Token': access, 'Content-Type': 'application/json' },
        body: secret ? JSON.stringify({ options: { cas: 0 }, data: credential.parse(secret) }) : undefined,
      });
      if (response.status === 404 && method !== 'POST') return null;
      if (!response.ok || response.redirected) throw new PluginError('unavailable');
      if (method === 'GET') {
        const result = z.object({ data: z.object({ data: credential }) }).parse(await response.json());
        return result.data.data;
      }
      await response.body?.cancel();
      return null;
    } catch {
      throw new PluginError('unavailable');
    }
  }

  return {
    async put(path, secret) { await send('POST', path, secret); },
    get: path => send('GET', path),
    async destroy(path) { await send('DELETE', path); },
  };
}
