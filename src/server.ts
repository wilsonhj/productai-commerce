import { createApp } from './app.ts';
import { fixtureDeals } from './deals/fixture.ts';
import { createLiveDeals } from './deals/live.ts';

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new RangeError('PORT must be an integer from 1 to 65535');
}
const mode = process.env.DEALS_MODE ?? 'fixture';
if (mode !== 'fixture' && mode !== 'live') throw new Error('DEALS_MODE must be fixture or live');
const deals = mode === 'fixture' ? fixtureDeals : createLiveDeals(process.env.AXIOMS_API_KEY);
const server = createApp({ mode, deals });
server.listen(port, '127.0.0.1', () => console.log(`Listening on http://127.0.0.1:${port} (${mode})`));
function shutdown() {
  server.close(async () => { await deals.close?.(); });
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
