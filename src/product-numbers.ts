// Real products carry numbers that read like a ZIP code: LEGO 10294, 15000 BTU. This blanks a number
// with positive evidence of being one, for the product checks' five-digit postal test alone. The text
// stays as written for every other test. Anything that reads as a place or an address comes first and
// leaves the whole item untouched. A bare five-digit number is never accepted for lack of such words.

type Fields = { name: string; partNumber?: string; variant?: string };

// Units that real product names write after a five-digit figure, always a round one. "Pa" is
// case-sensitive: "PA" is Pennsylvania.
export const units = String.raw`(?:(?i:mah|btu|dpi|rpm|lumens?|watts?|lb)|Pa)(?![\p{L}\d])`;
const unit = new RegExp(String.raw`^[ -]*${units}`, 'u');
const measured = new RegExp(String.raw`(?<![\p{L}\d.,_])(\d{2}),?(\d{3})(?=[ -]?${units})`, 'gu');
const zoom = /(?<![\d.,-])\b\d{2,3}-\d{2,3}(?=(?:mm)? ?f\/\d)/g;

// Lines whose own numbering has five digits. Each needs its brand earlier in the same field.
// The number must then end the field, or follow one of the line's themes, which may precede a title.
const lines = [
  { brand: /\bLEGO\b/i, numbers: /^(?:1[01]|21|3[01]|4[0-5]|60|7[015-7]|80|92)\d{3}$/, themes: [
    [/Star Wars$/i, /^75/], [/Technic$/i, /^42/], [/(?:Icons|Creator Expert)$/i, /^10/], [/Ideas$/i, /^213/],
    [/Architecture$/i, /^210/], [/(?:Harry Potter|Marvel|Speed Champions|Jurassic World)$/i, /^76/],
    [/Ninjago$/i, /^7[01]/], [/Super Mario$/i, /^71/], [/City$/i, /^60/], [/Friends$/i, /^4[12]/],
    [/Creator$/i, /^31/], [/Classic$/i, /^1[01]/], [/Disney$/i, /^43/], [/Minecraft$/i, /^21/],
  ] as [RegExp, RegExp][] },
  { brand: /\bPlaymobil\b/i, numbers: /^7[01]\d{3}$/, themes: [] },
];
// Intel Core desktop models, such as 10400, 12100 or 14700, only directly after the tier.
const coreTier = /\bi[3579][ -]$/i;
const coreModel = /^1[0-4][1-9](?:00|05|10|20|50|90)$/;
// Words that may trail a set number without turning it into a town's postal code.
const trailing = /^(?:[ ,]*\(?(?:building (?:set|kit|toy)|set|kit|toy|model|new|sealed|retired|exclusive)\)?)*[ ).]*$/i;

// Words for a place, a delivery, a US state or a country.
const place = /\b(?:near|nearby|in|at|around|ship|shipped|shipping|send|deliver|delivery|mail|store|stores|shop|pickup|pick up|area|local|county|town|village|nearest|street|avenue|road|boulevard|ave|blvd|rd|ln|hwy|po box|p o box|post office box|apt|apartment|suite|rue|via|calle|piazza|piazzale|viale|vicolo|corso|strada|paseo|plaza|avenida|carrer|camino|quai|impasse|chemin|markt|[a-z]*(?:strasse|straat|str|gasse|gracht|laan|weg|platz|allee)|alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|usa|united states|germany|deutschland|france|italy|italia|spain|espana|japan|canada|australia|netherlands)\b/;
// Large US and European cities. LEGO Architecture sets, numbered 210xx, are named after them.
const city = new RegExp(String.raw`\b(?:${[
  'manhattan|brooklyn|queens|bronx|los angeles|beverly hills|chicago|houston|phoenix|philadelphia|san antonio|san diego|dallas|austin|san francisco|seattle|denver|boston|miami|atlanta|las vegas|portland|detroit|berlin|hamburg|munich|munchen|cologne|koln|frankfurt|stuttgart|dusseldorf|dortmund|essen|leipzig|dresden|hannover|nuremberg|nurnberg|bremen|paris|marseille|lyon|toulouse|nantes|strasbourg|bordeaux|lille|rome|roma|milan|milano|naples|napoli|turin|torino|palermo|genoa|genova|bologna|florence|firenze|venice|venezia|madrid|barcelona|valencia|seville|sevilla|zaragoza|malaga|bilbao|amsterdam|london|vienna|tokyo|sydney|melbourne|toronto|vancouver|montreal',
  'albuquerque|anaheim|arlington|bakersfield|baltimore|baton rouge|birmingham|boise|buffalo|charlotte|cincinnati|cleveland|columbus|corpus christi|des moines|durham|el paso|fort worth|fremont|fresno|grand rapids|greensboro|hartford|henderson|honolulu|indianapolis|irvine|jacksonville|jersey city|laredo|lexington|lincoln|long beach|louisville|lubbock|madison|memphis|mesa|milwaukee|minneapolis|nashville|new orleans|newark|oakland|omaha|orlando|pittsburgh|plano|raleigh|reno|richmond|riverside|rochester|sacramento|saint louis|saint paul|salt lake city|san bernardino|san jose|santa ana|scottsdale|spokane|st louis|st paul|st petersburg|stockton|tacoma|tampa|toledo|tucson|tulsa|wichita',
  'aachen|augsburg|bielefeld|bochum|bonn|braunschweig|chemnitz|duisburg|erfurt|freiburg|gelsenkirchen|halle|karlsruhe|kassel|kiel|krefeld|lubeck|magdeburg|mainz|mannheim|monchengladbach|munster|rostock|wiesbaden|wuppertal',
  'dijon|grenoble|le havre|le mans|montpellier|nimes|reims|rennes|saint etienne|toulon',
  'bari|brescia|catania|messina|modena|padova|padua|parma|prato|trieste|verona',
  'alicante|cordoba|gijon|granada|las palmas|murcia|palma|valladolid|vigo',
].join('|')})\b`);
// A numbered street, including a five-digit house number.
const street = /\b\d{1,6} (?:[a-z0-9]+ ){1,4}(?:way|place|pl|circle|cir|terrace|ter|parkway|pkwy|trail|trl|st|rd|ave|ln|drive|dr|blvd|court|ct)\b/;
// A house number: one to four digits, perhaps with "bis", "ter" or a letter, then a word that is not a
// unit or product word, perhaps after compass letters or initials. Also "14Elm" and "14th Broadway", but not "12th Gen".
const house = /(?:(?<![\p{L}\d.]|f\/)|(?<=\b(?:no|nr|n)\.))\d{1,4}(?:bis|ter|[a-h])?[^\p{L}\p{N}]+(?!(?:gb|tb|ft|inch|pack|power|ports?|volts?|v|pieces?|pcs|buttons?)(?![\p{L}\d]))(?:\p{L}[^\p{L}\p{N}]+){0,3}\p{L}{2}/iu;
const gluedHouse = /(?<![\p{L}\d.]|f\/)\d{1,4}(?:\p{Lu}\p{Ll}{2}|(?:st|nd|rd|th)[^\p{L}\p{N}]+(?![Gg]en(?:eration)?\b)\p{L}{2})/u;
// State codes, in any case just before the number or at the end of another field.
const codes = 'AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC|PR';
// In capitals a code counts anywhere. "DC" is also a LEGO theme, so it only counts beside the number.
const anyCode = new RegExp(String.raw`(?<![\p{L}\d.-])(?:${codes.replace('|DC', '')})(?![\p{L}\d.-])`, 'u');
const lastCode = new RegExp(String.raw`(?:^|[^\p{L}\d])(?:${codes})[^\p{L}\d]*$`, 'iu');
// Other digits that could make a postal code or a telephone number.
const fourDigits = /(?<![\p{L}\d])\d{4}(?!\d)/u;
const grouped = /(?<![\p{L}\d])\d{2,}[^\p{L}\d]+\d{2,}(?![\p{L}\d])/u;
const digitsBefore = /(?<![\p{L}\d])(?:0\d+|\d{2})[^\p{L}\d]*$/u;
// Evidence other than a unit also refuses a short number there, as in "Jungfernstieg 7". A unit keeps
// "Anker 737 24000 mAh": a shopper does not write one after a postal code by accident.
const shortBefore = /(?<![\p{L}\d]|\p{L}-)\d{1,3}[a-hA-C]?[^\p{L}\d]*$/u;

// Product wording whose digits are no address: "11 in 1", "16/512 GB" and "2024 model".
export const memoryPair = /\b(?:4|8|12|16|18|24|32|36|48|64|96|128)\/(?:128|256|512|1|2|4|8) ?(?:GB|TB)\b/gi;
export const modelYear = /\b20[1-3]\d(?= model\b)/gi;
const plainly = (text: string) => text.replace(/\d+[ -]?in[ -]?1\b/gi, ' ').replace(memoryPair, ' memory ').replace(modelYear, ' year ');
// Indiana Jones is not a state.
const fold = (text: string) => plainly(text).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/_/g, ' ').replace(/indiana jones/g, ' ');

export function withoutProductNumbers(fields: Fields): Fields {
  const entries = (['name', 'partNumber', 'variant'] as const).flatMap(key => fields[key]
    ? [{ key, text: fields[key].normalize('NFKC').replace(measured, '$1$2 ').replace(zoom, ' lens ') }] : []);
  const texts = entries.map(entry => entry.text);
  const number = texts.join(' ').match(/(?<![\p{L}\d])\d{5}(?![\p{L}\d])/u)?.[0];
  const whole = new RegExp(String.raw`(?<![\p{L}\d])${number}(?![\p{L}\d])`, 'gu');
  const around = (text: string) => !number ? [] : [...text.matchAll(whole)]
    .map(match => ({ before: text.slice(0, match.index), after: text.slice(match.index + number.length) }));
  const skyline = !!number?.startsWith('210') && texts.some(text => /\bLEGO\b.*\bArchitecture\b/i.test(text));

  // The fields are read in every order, so an address cannot hide by being split between them.
  const orders = texts.flatMap((_, i) => {
    const turned = [...texts.slice(i), ...texts.slice(0, i)];
    return [turned.join(' '), turned.toReversed().join(' ')];
  });
  const placed = orders.some(joined => {
    const order = plainly(joined), plain = fold(joined), rest = order.replace(whole, ' item ');
    return place.test(plain) || anyCode.test(order) || (!skyline && city.test(plain)) || street.test(plain.replace(/[^a-z0-9]+/g, ' '))
      || house.test(order) || gluedHouse.test(order) || fourDigits.test(rest) || grouped.test(rest)
      || around(order).some(({ before }) => digitsBefore.test(before)
        || lastCode.test(before));
  }) || texts.some(text => !text.match(whole) && lastCode.test(text));
  if (placed) return fields;

  const result: Fields = { name: fields.name };
  for (const { key, text } of entries) result[key] = text;
  const places = entries.flatMap(({ key, text }) => around(text).map(found => ({ key, ...found })));
  // Only a number that stands as its own word can be explained. "LEGO.10115" is not one.
  const alone = places.every(({ before, after }) => /(?:^|[ (]|\bi[3579]-)$/i.test(before) && /^(?:$|[ ),]|\.(?: |$))/.test(after));
  const short = orders.some(order => around(plainly(order)).some(({ before }) => shortBefore.test(before)));
  const proven = number && alone && places.some(({ key, before, after }) =>
    (/(?:00|50)$/.test(number) && unit.test(after))
    // The shopper labelled it as the part number. That field has no spaces, so it holds only this.
    || !short && ((key === 'partNumber' && /\p{L}{2}/u.test(fields.name))
    || (coreModel.test(number) && coreTier.test(before))
    || lines.some(line => line.brand.test(before) && line.numbers.test(number)
      && (trailing.test(after)
        || line.themes.some(([theme, range]) => theme.test(before.replace(/[ (]+$/, '')) && range.test(number))))));
  if (proven) for (const { key, text } of entries) result[key] = text.replace(whole, ' item ');
  return result;
}
