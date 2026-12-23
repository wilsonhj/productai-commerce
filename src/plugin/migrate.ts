import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { pluginDatabaseUrl } from '../pilot.ts';

const folder = new URL('./sql/', import.meta.url);

export async function migrate(pool: Pool) {
  const names = (await readdir(folder)).filter(name => name.endsWith('.sql')).sort();
  if (!names.length || names.some((name, i) => !/^\d{3}-[a-z-]+\.sql$/.test(name) || Number(name.slice(0, 3)) !== i + 1)) {
    throw new Error('Invalid Commerce migration sequence');
  }
  const tx = await pool.connect();
  let discard = false;
  try {
    await tx.query('BEGIN');
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('commerce-migrations',0))");
    await tx.query('CREATE TABLE IF NOT EXISTS plugin_migrations (name text PRIMARY KEY, digest text NOT NULL)');
    const { rows } = await tx.query('SELECT name, digest FROM plugin_migrations ORDER BY name');
    if (rows.length > names.length) throw new Error('Database is newer than the Commerce service');
    for (const [i, name] of names.entries()) {
      const sql = await readFile(new URL(name, folder), 'utf8');
      const digest = createHash('sha256').update(sql).digest('hex');
      if (rows[i]) {
        if (rows[i].name !== name || rows[i].digest !== digest) throw new Error('Commerce migration drift');
        continue;
      }
      await tx.query(sql);
      await tx.query('INSERT INTO plugin_migrations VALUES ($1, $2)', [name, digest]);
    }
    // Bind a schema to its deployment before serving or running any recovery.
    await tx.query('CREATE TABLE IF NOT EXISTS plugin_deployment (singleton boolean PRIMARY KEY CHECK (singleton), binding text NOT NULL)');
    await tx.query('COMMIT');
  } catch (error) {
    try { await tx.query('ROLLBACK'); } catch { discard = true; }
    throw error;
  } finally {
    tx.release(discard);
  }
}

if (import.meta.main) {
  try {
    const pool = new Pool({ connectionString: pluginDatabaseUrl(process.env), connectionTimeoutMillis: 5000 });
    pool.on('error', () => { process.exitCode = 1; });
    try { await migrate(pool); } finally { await pool.end(); }
  } catch {
    console.error('Commerce migration failed');
    process.exitCode = 1;
  }
}
