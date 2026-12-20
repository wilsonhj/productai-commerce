import { createHash, randomBytes } from 'node:crypto';

type Approval = { token: string; expires: number; fingerprint: string };

export function fingerprint(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/** One short-lived approval per reader per workflow. Store only hashes and opaque tokens. */
export function createApprovals(now: () => number) {
  const entries = new Map<string, Approval>();

  function invalidate(session: string) {
    entries.delete(fingerprint(session));
  }

  function issue(session: string, scope: string) {
    const time = now();
    for (const [id, entry] of entries) if (entry.expires <= time) entries.delete(id);
    if (entries.size >= 128) return;
    const token = randomBytes(32).toString('hex');
    const expires = time + 120_000;
    entries.set(fingerprint(session), { token, expires, fingerprint: scope });
    return { approval: token, expiresAt: new Date(expires).toISOString() };
  }

  // Consume before parsing or awaiting, even for an edited request.
  function consume(session: string, token: unknown) {
    const entry = entries.get(fingerprint(session));
    if (!entry || entry.token !== token) return;
    invalidate(session);
    if (entry.expires > now()) return entry.fingerprint;
  }

  return { invalidate, issue, consume };
}
