const day = 86_400_000;

// Gregorian Easter, Oudin's method (https://aa.usno.navy.mil/faq/easter).
// Date.UTC rolls days beyond March 31 into April.
function easter(year) {
  const century = Math.floor(year / 100);
  const cycle = year % 19;
  const correction = Math.floor((century - 17) / 25);
  let moon = (century - Math.floor(century / 4) - Math.floor((century - correction) / 3) + 19 * cycle + 15) % 30;
  if (moon === 29 || (moon === 28 && cycle > 10)) moon--;
  const weekday = (year + Math.floor(year / 4) + moon + 2 - century + Math.floor(century / 4)) % 7;
  return Date.UTC(year, 2, 28 + moon - weekday);
}

// Good Friday and Easter Monday are TARGET closing days. Only Thursday's
// dated table bridges the gap until Tuesday at 15:00 UTC (16:00 CET).
export function rateExpiry(asOf, now) {
  if (typeof asOf !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(asOf)) return;
  const start = Date.parse(asOf + 'T00:00:00Z');
  if (!(start <= now) || !new Date(start).toISOString().startsWith(asOf)) return;
  const beforeEaster = start + 3 * day === easter(new Date(start).getUTCFullYear());
  const end = start + 5 * day + (beforeEaster ? 15 * 3_600_000 : 0);
  if (now < end) return end;
}
