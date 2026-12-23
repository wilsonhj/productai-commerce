// Run the same store suite as CI, failing closed if no disposable database is configured.
if (!process.env.TEST_DATABASE_URL) throw new Error('Set TEST_DATABASE_URL to a loopback test database');
await import('../../test/plugin-store.test.ts');
