import type { GuideCard } from './guide.ts';
import type { Mode } from './simplycodes/service.ts';

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function renderPage(cards: GuideCard[], mode: Mode): string {
  const cardHtml = cards
    .map((c) => {
      const merchant = mode === 'live' ? c.merchant : c.replayMerchant;
      return `<article class="card" data-merchant="${esc(merchant)}">
  <p class="eyebrow">${esc(mode === 'live' ? c.merchant : `${c.merchant} · replays ${c.replayMerchant}`)}</p>
  <h3>${esc(c.title)}</h3>
  <p>${esc(c.pick)}</p>
  <div class="actions">
    <button type="button" class="check">Check store savings</button>
    <a class="retailer" href="${esc(c.retailerUrl)}" target="_blank" rel="noopener">Visit retailer</a>
  </div>
  <div class="results" aria-live="polite"></div>
</article>`;
    })
    .join('\n');

  const banner =
    mode === 'live'
      ? `<div class="banner live">Live · answers come from SimplyCodes Verified Deals</div>`
      : `<div class="banner replay">Offline replay · sample answers only, nothing here is a real SimplyCodes result. Try <code>offers.example</code>, <code>no.example</code>, <code>withheld.example</code>, <code>stale.example</code>, <code>ratelimited.example</code>, <code>pending.example</code> or <code>down.example</code>.</div>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Holiday Savings Check</title>
<style>
:root { --bg:#fbf8f3; --fg:#1d1b18; --muted:#6b645b; --card:#fff; --line:#e7e0d5; --accent:#b3261e; --ok:#1f7a45; --warn:#a15c00; --bad:#9b1c1c; --chip:#f2ece3; }
@media (prefers-color-scheme: dark) { :root { --bg:#151412; --fg:#f2eee8; --muted:#a59d92; --card:#1f1d1a; --line:#35312c; --accent:#ff8a80; --ok:#6fd39a; --warn:#f0b35a; --bad:#ff8f8f; --chip:#2a2723; } }
* { box-sizing:border-box; }
body { margin:0; background:var(--bg); color:var(--fg); font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif; }
main { max-width:960px; margin:0 auto; padding:24px 16px 64px; }
h1 { font-size:clamp(1.8rem,4vw,2.6rem); line-height:1.15; margin:8px 0; }
h2 { font-size:1.25rem; margin:32px 0 12px; }
h3 { margin:4px 0 6px; font-size:1.1rem; }
.lede { color:var(--muted); max-width:60ch; }
.banner { padding:10px 14px; border-radius:10px; font-size:.9rem; margin-bottom:16px; }
.banner.live { background:color-mix(in srgb,var(--ok) 14%,transparent); }
.banner.replay { background:color-mix(in srgb,var(--warn) 16%,transparent); }
.tools { display:grid; grid-template-columns:repeat(auto-fit,minmax(280px,1fr)); gap:16px; }
form, .card { background:var(--card); border:1px solid var(--line); border-radius:14px; padding:16px; }
label { display:block; font-weight:600; margin-bottom:6px; }
.row { display:flex; gap:8px; flex-wrap:wrap; }
input { flex:1 1 160px; min-width:0; padding:10px 12px; border:1px solid var(--line); border-radius:10px; background:var(--bg); color:var(--fg); font:inherit; }
button, .btn { padding:10px 14px; border-radius:10px; border:0; background:var(--accent); color:#fff; font:inherit; font-weight:600; cursor:pointer; text-decoration:none; display:inline-block; }
button.ghost { background:var(--chip); color:var(--fg); }
button:disabled { opacity:.6; cursor:progress; }
.grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(260px,1fr)); gap:16px; }
.eyebrow { color:var(--muted); font-size:.8rem; text-transform:uppercase; letter-spacing:.04em; margin:0; }
.actions { display:flex; gap:12px; align-items:center; flex-wrap:wrap; margin-top:8px; }
.retailer { color:var(--fg); }
.results:empty { display:none; }
.results, .form-results { margin-top:14px; border-top:1px dashed var(--line); padding-top:12px; }
.form-results:empty { display:none; }
.capsule { margin:0 0 8px; }
.prov { color:var(--muted); font-size:.85rem; margin:8px 0 0; }
.notice { padding:10px 12px; border-radius:10px; background:var(--chip); margin:8px 0; }
.notice.stale { background:color-mix(in srgb,var(--warn) 18%,transparent); }
.notice.err { background:color-mix(in srgb,var(--bad) 14%,transparent); }
ol.offers { list-style:none; padding:0; margin:0; display:grid; gap:10px; }
ol.offers li { border:1px solid var(--line); border-radius:12px; padding:12px; }
.offer-title { font-weight:600; }
.chips { display:flex; gap:6px; flex-wrap:wrap; margin:6px 0; }
.chip { background:var(--chip); border-radius:999px; padding:2px 10px; font-size:.8rem; }
.status-green { color:var(--ok); } .status-yellow { color:var(--warn); } .status-red { color:var(--bad); } .status-untested { color:var(--muted); }
.feedback { margin-top:8px; display:flex; gap:6px; flex-wrap:wrap; align-items:center; font-size:.9rem; }
.feedback button { padding:6px 10px; font-size:.85rem; }
code.lit { font-size:1rem; padding:2px 8px; background:var(--chip); border-radius:6px; }
footer { margin-top:40px; color:var(--muted); font-size:.85rem; }
</style>
</head>
<body>
<main>
${banner}
<p class="eyebrow">Holiday 2026</p>
<h1>Check the store before you check out.</h1>
<p class="lede">Every answer below comes from codes SimplyCodes actually tried at checkout, ranked the way SimplyCodes ranks them, with the date of the last test. No guessing, no expired-code roulette.</p>

<section class="tools" aria-label="Savings tools">
  <form id="store-form">
    <label for="store">Shopping somewhere?</label>
    <div class="row">
      <input id="store" name="merchant" placeholder="Store name or domain, e.g. rei.com" autocomplete="off" required>
      <button type="submit">Find codes</button>
    </div>
    <div class="form-results" aria-live="polite"></div>
  </form>
  <form id="code-form">
    <label for="code-store">Got a code? See if it is real.</label>
    <div class="row">
      <input id="code-store" name="merchant" placeholder="Store" autocomplete="off" required>
      <input id="code" name="code" placeholder="Code" autocomplete="off" required maxlength="64">
      <button type="submit">Check</button>
    </div>
    <div class="form-results" aria-live="polite"></div>
  </form>
</section>

<h2>Gift guide</h2>
<div class="grid">
${cardHtml}
</div>

<footer>Promo code verification by SimplyCodes via Axioms.ai. Store links are relayed exactly as SimplyCodes returns them. Prices are not checked.</footer>
</main>
<script>
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) n.append(k);
  return n;
};
const fmtDate = (iso) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
function ago(iso) {
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86400000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return days + ' days ago';
}
const STATUS = { green: 'Worked at last test', yellow: 'Mixed results', red: 'Failed last test', untested: 'Not tested' };

function failureView(err) {
  const box = el('div', { class: 'notice err', role: 'status' });
  const msg = {
    unconfigured: 'Live lookups are off on this server.',
    unauthorized: 'This app is not authorized with SimplyCodes right now.',
    access_pending: 'SimplyCodes has not approved this app yet.',
    rate_limited: 'Too many lookups right now.',
    merchant_not_found: 'SimplyCodes does not know that store.',
    tool_moved: 'SimplyCodes moved this service. The app needs an update.',
    invalid_response: 'SimplyCodes answered in a format this app does not understand yet.',
    unavailable: 'Could not reach SimplyCodes.',
  }[err.kind] || 'Something went wrong.';
  box.append(el('strong', {}, msg), ' ', err.reason || '');
  if (err.retryAfterSeconds) box.append(' Try again in about ' + err.retryAfterSeconds + 's.');
  if (err.applyUrl) box.append(' ', el('a', { href: err.applyUrl, target: '_blank', rel: 'noopener' }, 'Apply for access'));
  box.append(el('div', { class: 'prov' }, 'You can still shop normally; nothing was assumed about codes.'));
  return box;
}

function provenance(r) {
  const p = r.provenance;
  const bits = ['Verified by SimplyCodes'];
  bits.push(p.verifiedAt ? 'last checkout test ' + fmtDate(p.verifiedAt) : 'no test date on record');
  if (r.channelsObserved.length) bits.push('observed on ' + r.channelsObserved.join(', ').replaceAll('_', ' '));
  const line = el('p', { class: 'prov' }, bits.join(' · '));
  if (p.methodologyUrl) line.append(' · ', el('a', { href: p.methodologyUrl, target: '_blank', rel: 'noopener' }, 'how it is tested'));
  return line;
}

function offerItem(o, lookupId) {
  const chips = el('div', { class: 'chips' });
  if (o.percentOff != null) chips.append(el('span', { class: 'chip' }, o.percentOff + '% off'));
  if (o.amountOff != null) chips.append(el('span', { class: 'chip' }, '$' + o.amountOff + ' off'));
  if (o.minimumSpendCents) chips.append(el('span', { class: 'chip' }, 'min $' + (o.minimumSpendCents / 100).toFixed(0)));
  if (o.storewide) chips.append(el('span', { class: 'chip' }, 'storewide'));
  if (o.exclusive) chips.append(el('span', { class: 'chip' }, 'exclusive'));
  if (o.endsOn) chips.append(el('span', { class: 'chip' }, 'ends ' + o.endsOn));

  const stats = [];
  if (o.successRate != null) stats.push(Math.round(o.successRate * 100) + '% success' + (o.checkoutTests ? ' over ' + o.checkoutTests + ' checkout tests' : ''));
  stats.push(o.lastVerifiedAt ? 'last tested ' + ago(o.lastVerifiedAt) : 'never tested');

  const li = el('li', {},
    el('div', { class: 'status-' + o.status }, '● ' + STATUS[o.status]),
    el('div', { class: 'offer-title' }, o.title || 'Untitled offer'),
    chips,
    el('div', { class: 'prov' }, stats.join(' · ')),
  );

  const actions = el('div', { class: 'actions' });
  const fb = el('div', { class: 'feedback', hidden: true });
  const reveal = () => { fb.hidden = false; };
  if (o.code) {
    actions.append(el('code', { class: 'lit' }, o.code), el('button', { type: 'button', class: 'ghost', onclick: () => { navigator.clipboard?.writeText(o.code); reveal(); } }, 'Copy'));
  } else if (o.revealUrl) {
    actions.append(el('a', { class: 'btn', href: o.revealUrl, target: '_blank', rel: 'noopener', onclick: reveal }, 'Reveal code'));
  }
  if (o.storeUrl) actions.append(el('a', { href: o.storeUrl, target: '_blank', rel: 'noopener' }, 'Go to store'));
  li.append(actions);

  if (o.codeRef) {
    const send = async (outcome, issue) => {
      fb.querySelectorAll('button').forEach((b) => (b.disabled = true));
      const res = await fetch('/api/outcome', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lookupId, codeRef: o.codeRef, outcome, issue }) });
      const body = await res.json().catch(() => ({}));
      fb.replaceChildren(el('span', {}, body.note || body.reason || 'Could not record that.'));
    };
    fb.append(
      el('span', {}, 'Did it work?'),
      el('button', { type: 'button', class: 'ghost', onclick: () => send('worked') }, 'Yes'),
      el('button', { type: 'button', class: 'ghost', onclick: () => send('failed', 'invalid') }, 'Rejected'),
      el('button', { type: 'button', class: 'ghost', onclick: () => send('failed', 'minimum_not_met') }, 'Minimum not met'),
      el('button', { type: 'button', class: 'ghost', onclick: () => send('expired') }, 'Expired'),
      el('button', { type: 'button', class: 'ghost', onclick: () => send('not_applicable') }, 'Did not try'),
    );
    li.append(fb);
  }
  return li;
}

function lookupView(data) {
  if (!data.ok) return failureView(data.error);
  const r = data.result;
  const box = el('div');
  box.append(el('p', { class: 'eyebrow' }, r.merchant.name + (r.merchant.domain ? ' · ' + r.merchant.domain : '') + (data.mode === 'replay' ? ' · SAMPLE' : '')));
  if (r.stale) box.append(el('div', { class: 'notice stale' }, 'These results are dated: SimplyCodes says its last tests are behind schedule. Treat them as a starting point.'));
  const lead = {
    offers: null,
    confident_no: 'SimplyCodes tested codes here and none worked. Skip the code hunt and check out.',
    no_offers: 'SimplyCodes has no tested codes for this store right now, so it makes no claim either way.',
    withheld: 'SimplyCodes knows this store but has not published its test results yet.',
    unconfirmed: 'SimplyCodes could not confirm it matched this store, so nothing is shown.',
  }[r.state];
  if (lead) box.append(el('div', { class: 'notice' }, lead));
  if (r.capsule) box.append(el('p', { class: 'capsule' }, r.capsule));
  if (r.offers.length) {
    const list = el('ol', { class: 'offers' });
    for (const o of r.offers) list.append(offerItem(o, data.lookupId));
    box.append(list);
    if (r.servingMode === 'reveal') box.append(el('p', { class: 'prov' }, 'Codes open on SimplyCodes so the store gets credited correctly.'));
  }
  box.append(provenance(r));
  return box;
}

function codeCheckView(data) {
  if (!data.ok) return failureView(data.error);
  const r = data.result;
  const lead = {
    VERIFIED_OK: ['status-green', 'This code worked when SimplyCodes last tested it.'],
    CONFIDENT_NO: ['status-red', 'SimplyCodes tested this code and it did not work' + (r.channelsObserved.length ? ' on ' + r.channelsObserved.join(', ').replaceAll('_', ' ') : '') + '.'],
    UNTESTED: ['status-untested', 'SimplyCodes has not tested this code, so it makes no claim either way.'],
    WITHHELD: ['status-untested', 'SimplyCodes has not published results for this store yet.'],
  }[r.verdict];
  const box = el('div', {},
    el('p', { class: 'eyebrow' }, r.merchant.name + (data.mode === 'replay' ? ' · SAMPLE' : '')),
    el('p', { class: lead[0] }, el('strong', {}, lead[1])),
  );
  if (r.capsule) box.append(el('p', { class: 'capsule' }, r.capsule));
  box.append(el('p', { class: 'prov' }, 'Verified by SimplyCodes · ' + (r.verifiedAt ? 'last test ' + fmtDate(r.verifiedAt) : 'no test date on record')));
  return box;
}

async function run(button, target, request, view) {
  button.disabled = true;
  target.replaceChildren(el('p', { class: 'prov' }, 'Asking SimplyCodes…'));
  try {
    const res = await request();
    const data = await res.json();
    target.replaceChildren(view(data));
  } catch {
    target.replaceChildren(failureView({ kind: 'unavailable', reason: '' }));
  } finally {
    button.disabled = false;
  }
}

const lookup = (merchant) => fetch('/api/offers?merchant=' + encodeURIComponent(merchant));

document.querySelectorAll('.card').forEach((card) => {
  const btn = card.querySelector('.check');
  btn.addEventListener('click', () => run(btn, card.querySelector('.results'), () => lookup(card.dataset.merchant), lookupView));
});

document.getElementById('store-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.currentTarget;
  run(f.querySelector('button'), f.querySelector('.form-results'), () => lookup(f.merchant.value), lookupView);
});

document.getElementById('code-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.currentTarget;
  run(f.querySelector('button'), f.querySelector('.form-results'),
    () => fetch('/api/check-code', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ merchant: f.merchant.value, code: f.code.value }) }),
    codeCheckView);
});
</script>
</body>
</html>`;
}
