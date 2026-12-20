// Only the interactive npm commands infer live settings. Direct server and Docker launches stay explicit.
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { localSettings } from './local-settings.ts';

function settings(file: string) {
  try {
    return parseEnv(readFileSync(file, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw new Error(`Cannot load ${file}. Check its permissions and format.`);
  }
}

try {
  const notice = localSettings(process.env, process.argv[2] === '--demo', settings);
  if (notice) console.warn(notice);
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
await import('./server.ts');
