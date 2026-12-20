import assert from 'node:assert/strict';
import test from 'node:test';
import { japanCameraSnapshots, japanCameraTargets } from '../src/japan-camera.ts';

const item = { name: 'Sony a7 V', partNumber: 'ILCE-7M5', variant: 'Body only', condition: 'new', market: 'JP', currency: 'JPY' };
const title = 'SONY（ソニー） ILCE-7M5 α7 V ボディ デジタル一眼カメラ Eマウント ブラック';
const price = (text: string) => `<span class="price_">${text}</span>`;
const row = (label: string, value: string) => `<tr><th>${label}</th><td>${value}</td></tr>`;
// Synthetic storefront fields. The only request destination comes from the adapter.
const fixture = `<title>家庭電化製品の店 「GIGA」～kakaku.web～${title}: カメラ</title>
  <meta name="keywords" content="test,4548736173774,67145,camera">
  <table><tr><td> ${title} </td></tr></table><p>商品は日本国内向けモデルです。 「日本語のみ」で、他言語への変更は非対応</p>
  <table class="formdetail_ goodsspec_">
    ${row('メーカー :', 'SONY（ソニー）')}
    ${row('型番 :', 'ILCE-7M5-BODY')}
    ${row('標準価格 :', 'オープン価格')}
    ${row(price('特価 :'), price('￥234,567(税込)'))}
    ${row('在庫 :', '○在庫あり')}
    <tr><th>送料区分 :</th><td id="pclass">test</td></tr>
  </table>
  <input name="goods" type="hidden" value="67145">
  <input type="checkbox" name="goods" value="99">${price('￥2,345')}`;

// TextEncoder only emits UTF-8. Invert Node's two-byte decoder for the test alphabet.
const bytes = new Map<string, number[]>();
const decoder = new TextDecoder('shift_jis');
for (let lead = 0x81; lead <= 0xef; lead++) {
  if (lead > 0x9f && lead < 0xe0) continue;
  for (let tail = 0x40; tail <= 0xfc; tail++) {
    const pair = [lead, tail];
    const char = decoder.decode(Uint8Array.from(pair));
    if (char.length === 1 && char !== '\uFFFD') bytes.set(char, pair);
  }
}

function page(html = fixture, headers = {}) {
  const body = Uint8Array.from([...html].flatMap(c => {
    if (c.charCodeAt(0) < 128) return [c.charCodeAt(0)];
    assert.ok(bytes.has(c), 'unencodable test character');
    return bytes.get(c)!;
  }));
  return new Response(body, { headers: { 'Content-Type': 'text/html; charset=Shift_JIS', ...headers } });
}

test('Japan camera reads only an explicit domestic body request', async () => {
  for (const change of [
    { name: 'Sony a7 IV' }, { name: 'Sony a7 V kit' }, { name: 'Sony a7 V US' },
    { partNumber: 'ILCE7M5/B' }, { partNumber: 'ILCE-7M5M' }, { variant: 'Zoom lens kit' },
    { partNumber: undefined, variant: undefined }, { market: 'US' }, { currency: 'USD' },
    { condition: 'any' }, { condition: 'used' },
  ]) {
    const request = { ...item, ...change };
    assert.deepEqual(japanCameraTargets(request), []);
    assert.deepEqual(await japanCameraSnapshots(request, async () => assert.fail('unexpected request')), []);
  }
  assert.equal(japanCameraTargets({ ...item, name: 'Sony α7 V body', variant: undefined }).length, 1);
});

test('one fixed request preserves cache age and whole yen, with no invented condition', async () => {
  const [target] = japanCameraTargets(item);
  assert.match(target.productName, /Japan domestic, Japanese-only menus/);
  const calls: unknown[] = [];
  const date = new Date(Date.now() - 180000).toUTCString();
  const [result] = await japanCameraSnapshots(item, async (url, options) => {
    calls.push([url, options?.method, options?.credentials, options?.redirect, !!options?.signal]);
    return page(fixture, { Date: date, Age: '120' });
  });
  assert.deepEqual(calls, [[target.url, 'GET', 'omit', 'error', true]]);
  assert.deepEqual(result, {
    merchant: new URL(target.url).hostname.replace(/^www\./, ''), url: target.url, priceCents: 23_456_700,
    stock: 'in_stock', currency: 'JPY', checkedAt: new Date(date).toISOString(),
  });
  const sold = await japanCameraSnapshots(item, async () => page(fixture.replace('○在庫あり', '×在庫なし')));
  assert.equal(sold[0].stock, 'out_of_stock');
  assert.equal(sold[0].priceCents, null);
});

test('mismatched identities, editions, price terms and conflicting stock stay unpriced', async () => {
  for (const html of [
    fixture.replace('ILCE-7M5-BODY', 'ILCE-7M5M'), fixture.replace('α7 V', 'α7 IV'),
    fixture.replace('4548736173774', '4548736173775'), fixture.replace('value="67145"', 'value="67146"'),
    fixture.replace('日本国内向け', '海外仕様'), fixture.replace('日本語のみ', 'test'),
    fixture.replace('234,567', '23,45'), fixture.replace('税込', '税別'), fixture.replace('特価', '会員限定'),
    fixture.replace('○在庫あり', 'test'), fixture + '中古', fixture + '店頭受取限定', fixture + '法人限定', fixture + '品切れ', fixture + '販売停止',
    fixture + '入荷未定', fixture + '予約商品', fixture + '開封済み', fixture + '海外向けモデル',
    fixture + '会員様限定', fixture + '予約受付中', fixture + '×在庫なし', fixture + fixture,
    fixture + '販売終了', fixture + '￥345,678(税込)', fixture.replace(' ブラック </td>', ' ブラック kit </td>'),
    '<!--' + fixture + '-->', '<template>' + fixture + '</template>', '<script>' + fixture + '</script>',
  ]) {
    const response = page(html);
    const [row] = await japanCameraSnapshots(item, async () => response);
    assert.deepEqual([row.reason, row.priceCents, row.stock], ['ambiguous', null, 'unknown']);
  }
});

test('GIGA stock, condition and purchase restrictions override the standard price table', async () => {
  for (const label of [
    '品切', '販売休止中', '販売中止', '納期未定', 'OUT OF STOCK', 'sold out', 'Sold-Out',
    '新品同様', '新品ではありません', '国内正規品ではありません',
    '店頭販売のみ', '店頭受取のみ', '店舗受け取りのみ', '銀行振込限定', '銀行振込<span>のみ</span>',
  ]) {
    const [row] = await japanCameraSnapshots(item, async () => page(fixture + `<p>${label}</p>`));
    assert.deepEqual([row.reason, row.priceCents, row.stock], ['ambiguous', null, 'unknown'], label);
  }
});

test('optional pickup and payment methods leave the regular GIGA price intact', async () => {
  const options = '<p>国内正規品 新品 店頭販売・店頭受取も可能 銀行振込可</p>';
  const [row] = await japanCameraSnapshots(item, async () => page(fixture + options));
  assert.deepEqual([row.stock, row.priceCents], ['in_stock', 23_456_700]);
});

test('stale, wrong charset, oversized, redirected and failed reads expose no price or raw error', async () => {
  for (const response of [
    page(fixture, { Age: '86400' }), page(fixture, { Date: 'invalid' }),
    page(fixture, { 'Content-Type': 'text/html; charset=UTF-8' }),
    page(fixture, { 'Content-Length': '99999999' }), Response.redirect('https://example.org/'), null,
  ]) {
    const [row] = await japanCameraSnapshots(item, async () => {
      if (!response) throw new Error('private diagnostics');
      return response;
    });
    assert.deepEqual([row.reason, row.priceCents, row.stock], ['unavailable', null, 'unknown']);
    assert.doesNotMatch(JSON.stringify(row), /private diagnostics/);
  }
});
