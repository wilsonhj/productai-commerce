import type { FeedItem } from './merchant-feeds.ts';
import { readPage } from './retailer-snapshots.ts';

const url = 'https://www.giga-web.com/shop/g/g67145/';
const sku = '67145';
const heading = 'SONY（ソニー） ILCE-7M5 α7 V ボディ デジタル一眼カメラ Eマウント ブラック';
const productName = 'Sony α7 V ILCE-7M5 body only (Japan domestic, Japanese-only menus)';

export function japanCameraTargets({ name, partNumber, variant, condition, market, currency }: FeedItem) {
  if (market !== 'JP' || currency !== 'JPY' || condition !== 'new') return [];
  const match = /^Sony (?:a|α)7 ?V( body(?: only)?)?$/i.exec(name.trim());
  if (!match || (partNumber !== undefined && !/^ILCE-7M5$/i.test(partNumber))
    || (variant !== undefined && !/^body(?: only)?$/i.test(variant.trim()))
    || !(match[1] || variant || partNumber)) return [];
  return [{ url, sku, productName }];
}

type Snapshot = {
  merchant: string; url: string; currency: 'JPY'; checkedAt: string;
  stock: 'in_stock' | 'out_of_stock' | 'unknown'; priceCents: number | null;
  condition?: 'new'; reason?: 'unavailable' | 'ambiguous';
};

function conflictingTerms(text: string) {
  // Inline tags can split a Japanese label. Retain word boundaries for English stock notices.
  const labels = text.normalize('NFKC').replace(/&nbsp;/gi, ' ');
  const compact = labels.replace(/\s+/g, '');
  return /\b(?:out[ -]+of[ -]+stock|sold[ -]+out)\b/i.test(labels)
    || /品切(?!替|り替)|販売(?:停止|休止|中止|終了)|(?:入荷|納期)未定|予約商品|予約受付中|予約販売|売り切れ|売切|完売|取り寄せ|入荷待ち|欠品/.test(compact)
    || /中古|未使用品|展示品|訳あり|アウトレット|並行輸入|海外仕様|海外向けモデル|レンズキット|レンタル|整備済|開封品|開封済|新品同様/.test(compact)
    || /(?:新品|国内正規品)では(?:ありません|ない)/.test(compact)
    || /(?:(?:店頭|店舗)(?:販売|受け?取り?)|銀行振り?込み?)(?:限定|のみ)/.test(compact)
    || /ポイント利用後|法人限定|会員価格|会員様?限定|条件付|下取り|税別/.test(compact);
}

// This storefront has no structured offer. Match the one reviewed table, never
// an optional warranty, related accessory, or a price elsewhere in the page.
function gigaOffer(html: string) {
  if (/application\/ld\+json|itemprop\s*=/i.test(html)) return;
  const page = html.replace(/<!--[\s\S]*?(?:-->|$)|<script\b[^>]*>[\s\S]*?(?:<\/script\s*>|$)/gi, ' ');
  if (/<(?:script|template|noscript|textarea|iframe|style|xmp|plaintext|noembed|noframes|base)\b|\shidden\b|display\s*:\s*none|visibility\s*:\s*hidden/i.test(page)) return;
  const text = page.replace(/<[^<>]*>/g, ' ').replace(/\s+/g, ' ');
  // The title, visible heading and model cell are the only camera identifiers.
  // The order form also contains optional accessories with their own checkboxes.
  const title = '<title>家庭電化製品の店 「GIGA」～kakaku.web～' + heading + ': カメラ</title>';
  const goods = page.match(/<input\b(?=[^<>]*\btype="hidden")[^<>]*\bname="goods"[^<>]*>/gi);
  if (page.match(/<title\b/gi)?.length !== 1 || !page.includes(title)
    || !page.replace(/\s+/g, ' ').includes('> ' + heading + ' </td>')
    || text.match(/ILCE/gi)?.length !== 3 || goods?.length !== 1
    || goods[0] !== `<input name="goods" type="hidden" value="${sku}">`
    || !/<meta name="keywords" content="[^"]*,4548736173774,67145,/.test(page)) return;

  if (!text.includes('商品は日本国内向けモデルです。') || !text.includes('「日本語のみ」で、他言語への変更は非対応')
    || conflictingTerms(text)
    || text.match(/在庫/g)?.length !== 2 || text.match(/特価/g)?.length !== 1 || text.match(/税込/g)?.length !== 1) return;

  const parts = page.split('<table class="formdetail_ goodsspec_">');
  if (parts.length !== 2) return;
  const end = parts[1].indexOf('</table>');
  if (end < 0 || end > 4096) return;
  const table = parts[1].slice(0, end).replace(/\s+/g, ' ').replace(/> | </g, value => value.trim());
  const rows = table.split('</tr>');
  if (rows.length !== 7 || rows[6] !== ''
    || rows[0] !== '<tr><th>メーカー :</th><td>SONY（ソニー）</td>'
    || rows[1] !== '<tr><th>型番 :</th><td>ILCE-7M5-BODY</td>'
    || rows[2] !== '<tr><th>標準価格 :</th><td>オープン価格</td>'
    || !/^<tr><th>送料区分 :<\/th><td id="pclass">[^<]+<\/td>$/.test(rows[5])) return;
  const price = /^<tr><th><span class="price_">特価 :<\/span><\/th><td><span class="price_">￥([1-9]\d{0,2}(?:,\d{3}){1,2})\(税込\)<\/span><\/td>$/.exec(rows[3]);
  const stock = /^<tr><th>在庫 :<\/th><td>(○在庫あり|×在庫なし)<\/td>$/.exec(rows[4]);
  if (!price || !stock) return;
  // Feed amounts use hundredths even for a currency displayed as whole yen.
  // The page does not explicitly confirm new condition.
  if (stock[1] === '×在庫なし') return { priceCents: null, stock: 'out_of_stock' as const };
  return { priceCents: Number(price[1].replaceAll(',', '')) * 100, stock: 'in_stock' as const };
}

export async function japanCameraSnapshots(item: FeedItem, fetchProvider = globalThis.fetch): Promise<Snapshot[]> {
  if (!japanCameraTargets(item).length) return [];
  const started = Date.now();
  const row: Snapshot = { merchant: 'giga-web.com', url, currency: 'JPY',
    checkedAt: new Date(started).toISOString(), priceCents: null, stock: 'unknown' };
  const page = await readPage(new URL(url), fetchProvider, started, 'shift_jis').catch(() => null);
  if (!page || Date.now() - page.observed >= 86_400_000) return [{ ...row, reason: 'unavailable' }];
  const facts = gigaOffer(page.html);
  return facts ? [{ ...row, ...facts, checkedAt: new Date(page.observed).toISOString() }] : [{ ...row, reason: 'ambiguous' }];
}
