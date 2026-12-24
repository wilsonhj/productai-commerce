import { outputSchemas } from '../../src/plugin/contract.ts';

export interface PilotUrls {
  origin: string;
  mcp: string;
  browserCallback: string;
  axiomsCallback: string;
}

function urls(origin: string): PilotUrls {
  // Match COMMERCE_ORIGIN exactly. Never normalize a redirect before registration.
  if (URL.parse(origin)?.origin !== origin || !outputSchemas.preview.shape.reviewUrl.safeParse(origin).success) {
    throw new Error('Expected a canonical public HTTPS origin.');
  }
  return {
    origin,
    mcp: origin + '/mcp',
    browserCallback: origin + '/auth/callback',
    axiomsCallback: origin + '/settings/providers/callback',
  };
}

export function pilotOrigins(managed: string, selfHosted: string): Record<'managed' | 'self-hosted', PilotUrls> {
  if (managed === selfHosted) throw new Error('The two profiles need distinct hosts.');
  return { managed: urls(managed), 'self-hosted': urls(selfHosted) };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  try {
    if (args.length !== 2) throw new Error();
    console.log(JSON.stringify(pilotOrigins(args[0], args[1]), null, 2));
  } catch {
    console.error('Provide two distinct canonical HTTPS origins in order (managed, self-hosted).');
    process.exitCode = 1;
  }
}
