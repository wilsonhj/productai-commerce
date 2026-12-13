// Runs the purchase-case server over stdio, for an assistant on the operator's own machine.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createCaseServer } from './server.ts';

// A case names sellers the shopper chooses, so it is never served from a hosted or pilot profile.
if (process.env.PUBLIC_HOST || process.env.PILOT_MODE || process.env.VERCEL) {
  console.error('The purchase-case server runs in the local profile only.');
  process.exit(1);
}
await createCaseServer().connect(new StdioServerTransport());
