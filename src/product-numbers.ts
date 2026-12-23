// Real products carry numbers that read like a ZIP code: LEGO 10294, 15000 BTU. This blanks only the
// numbers with positive evidence of being one. The local and plugin product checks use the result for
// their five-digit postal check alone, so every other check still reads the text as written.
// A bare five-digit number is ambiguous. The lack of address words is never evidence.

type Fields = { name: string; partNumber?: string; variant?: string };

// A unit or a lens aperture written directly after a number says it measures something.
// "Pa" is case-sensitive: "PA" is Pennsylvania.
const unit = /(?<![\p{L}\d.,_])(?:\d{5}|\d{2},\d{3})(?=[ -]?(?:(?:[Mm][Aa][Hh]|mWh|Wh|BTU|btu|DPI|dpi|RPM|rpm|Hz|CFM|GPH|IOPS|(?:ANSI )?[Ll]umens?|lm|[Ww]atts?|lbs?|Pa)(?![\p{L}\d])))/gu;
const focal = /(?<![\d.,-])\b\d{2,3}-\d{2,3}(?=(?:mm)? ?f\/\d)/g;

// Lines whose own numbering has five digits. Each needs its brand earlier in the same field.
// The number must then end the field, or follow one of the line's themes, which may precede a title.
const lines = [
  { brand: /\bLEGO\b/i, numbers: /^(?:1[01]|21|3[01]|4[0-5]|60|7[015-7]|80|92)\d{3}$/, themes: [
    [/Star Wars$/i, /^75/], [/Technic$/i, /^42/], [/Icons$/i, /^10/], [/Creator Expert$/i, /^10/],
    [/Ideas$/i, /^213/], [/Architecture$/i, /^210/], [/Harry Potter$/i, /^76/], [/Marvel$/i, /^76/],
    [/Ninjago$/i, /^7[01]/], [/Speed Champions$/i, /^76/], [/Super Mario$/i, /^71/], [/City$/i, /^60/],
    [/Friends$/i, /^4[12]/], [/Creator$/i, /^31/], [/Classic$/i, /^1[01]/], [/Disney$/i, /^43/],
    [/Minecraft$/i, /^21/], [/Jurassic World$/i, /^76/],
  ] as [RegExp, RegExp][] },
  { brand: /\bPlaymobil\b/i, numbers: /^7[01]\d{3}$/, themes: [] },
];
// Intel Core desktop models, such as 10400, 12100 or 14700, only directly after the tier.
const coreTier = /\bi[3579][ -]$/i;
const coreModel = /^1[0-4][1-9](?:00|05|10|20|50|90)$/;
// Words that may trail a set number without turning it into a town's postal code.
const trailing = /^(?:[ ,]*\(?(?:building (?:set|kit|toy)|set|kit|toy|model|new|sealed|retired|exclusive)\)?)*[ ).]*$/i;

// Anything that says the text is about a place turns every exemption for a number off.
const context = /\b(?:near|nearby|in|at|around|ship|shipped|shipping|send|deliver|delivery|mail|store|stores|shop|pickup|pick up|area|local|county|town|village|nearest|street|avenue|road|boulevard|po box|p o box|post office box|apt|apartment|suite|rue|via|calle|[a-z]*(?:strasse|gasse|platz|allee))\b/;
// A numbered street, which the local product check does not fully cover.
const address = /\b\d{1,6} (?:[a-z0-9]+ ){1,4}(?:way|place|pl|circle|cir|terrace|ter|parkway|pkwy|trail|trl|st|rd|ave|ln|drive|dr|blvd|court|ct)\b/;
const states = /\b(?:alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|usa|united states|germany|deutschland|france|italy|italia|spain|espana|japan|canada|australia|netherlands)\b/;
const stateCodes = 'AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC|PR';
const lastCode = new RegExp(String.raw`(?:^|[^\p{L}\d])(?:${stateCodes})[^\p{L}\d]*$`, 'iu');
const nextCode = new RegExp(String.raw`^[^\p{L}\d]*(?:${stateCodes})(?![\p{L}\d])`, 'u');
// Large US and European cities. A city beside a number reads as its postal code.
const city = 'new york|manhattan|brooklyn|queens|bronx|los angeles|beverly hills|chicago|houston|phoenix|philadelphia|san antonio|san diego|dallas|austin|san francisco|seattle|denver|boston|miami|atlanta|las vegas|portland|detroit|berlin|hamburg|munich|munchen|cologne|koln|frankfurt|stuttgart|dusseldorf|dortmund|essen|leipzig|dresden|hannover|nuremberg|nurnberg|bremen|paris|marseille|lyon|toulouse|nantes|strasbourg|bordeaux|lille|rome|roma|milan|milano|naples|napoli|turin|torino|palermo|genoa|genova|bologna|florence|firenze|venice|venezia|madrid|barcelona|valencia|seville|sevilla|zaragoza|malaga|bilbao|amsterdam|london|vienna|tokyo|sydney|melbourne|toronto|vancouver|montreal';
const anyCity = new RegExp(String.raw`\b(?:${city})\b`);
const cityBefore = new RegExp(String.raw`\b(?:${city})[^a-z\d]*$`);

const fold = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const fiveDigits = /(?<![\p{L}\d])\d{5}(?![\p{L}\d])/gu;
// "1012AB" counts too.
const fourDigits = /(?<![\p{L}\d])\d{4}(?!\d)/u;
// Two groups of digits side by side, as in a telephone number.
const grouped = /(?<![\p{L}\d])\d{2,}[^\p{L}\d]+\d{2,}(?![\p{L}\d])/u;
const digitsBefore = /(?<![\p{L}\d])\d{2,}[^\p{L}\d]*$/u;
const digitsAfter = /^[^\p{L}\d]*\d+(?![\p{L}\d])/u;

export function withoutProductNumbers(fields: Fields): Fields {
  const entries = (['name', 'partNumber', 'variant'] as const)
    .flatMap(key => fields[key] ? [{ key, text: fields[key].normalize('NFKC').replace(unit, ' measure ').replace(focal, ' lens ') }] : []);
  const result: Fields = { name: fields.name };
  for (const { key, text } of entries) result[key] = text;

  // Two different five-digit numbers are never both explained.
  const found = new Set(entries.flatMap(({ text }) => text.match(fiveDigits) ?? []));
  if (found.size !== 1) return result;
  const [number] = found;
  // The fields are read in every order, so an address or a phone cannot hide by being split.
  const texts = entries.map(entry => entry.text);
  const orders = texts.flatMap((_, i) => {
    const turned = [...texts.slice(i), ...texts.slice(0, i)];
    return [turned.join(' '), turned.toReversed().join(' ')];
  });
  // "3 in 1" is a product phrase, and Indiana Jones is not a state.
  if (orders.some(order => {
    const plain = fold(order).replace(/_/g, ' ').replace(/\d[ -]?in[ -]?1\b/g, ' ').replace(/indiana jones/g, ' ');
    return context.test(plain) || states.test(plain) || address.test(plain.replace(/[^a-z0-9]+/g, ' '));
  })) return result;
  // LEGO Architecture sets are named after cities and numbered 210xx.
  const skyline = /^210/.test(number) && texts.some(text => /\bLEGO\b.*\bArchitecture\b/i.test(text));
  const whole = new RegExp(String.raw`(?<![\p{L}\d])${number}(?![\p{L}\d])`, 'gu');
  const around = (text: string) => [...text.matchAll(whole)]
    .map(match => ({ before: text.slice(0, match.index), after: text.slice(match.index + number.length) }));
  const places = entries.flatMap(({ key, text }) => around(text).map(place => ({ key, ...place })));
  // Only a number that stands as its own word can be explained. "LEGO.10115" is not one.
  if (places.some(({ before, after }) => !/(?:^|[ (]|\bi[3579]-)$/i.test(before) || !/^(?:$|[ ),]|\.(?: |$))/.test(after))) return result;

  // Other digits, or a place beside the number or in another field, can make it a postal code or a phone.
  if (orders.some(order => {
    const rest = order.replace(whole, ' item ');
    return fourDigits.test(rest) || grouped.test(rest)
      || around(order).some(({ before, after }) => digitsBefore.test(before) || digitsAfter.test(after)
        || lastCode.test(before) || nextCode.test(after));
  })) return result;
  const apart = texts.filter(text => !text.match(whole));
  if (!skyline && (apart.some(text => anyCity.test(fold(text)))
    || places.some(({ before, after }) => cityBefore.test(fold(before)) || anyCity.test(fold(after))))) return result;
  if (apart.some(text => lastCode.test(text))) return result;

  const proven = places.some(({ key, before, after }) =>
    // The shopper labelled it as the part number.
    (key === 'partNumber' && !before && !after && /\p{L}{2}/u.test(fields.name))
    || (coreModel.test(number) && coreTier.test(before))
    || lines.some(line => line.brand.test(before) && line.numbers.test(number)
      && (trailing.test(after)
        || line.themes.some(([theme, range]) => theme.test(before.replace(/[ (]+$/, '')) && range.test(number)))));
  if (proven) for (const { key, text } of entries) result[key] = text.replace(whole, ' item ');
  return result;
}
