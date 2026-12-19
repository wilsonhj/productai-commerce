// Check the remaining words after removing the requested model's aliases.
// Avoid reading opaque IDs or phrases such as "a 3 year warranty" as cameras.
export const cameraFamily = /\b(?:nikon z ?f(?:c)?|(?:nikon )?z ?r|(?:canon )?eos ?rp?|ilce ?\d[a-z0-9]*|(?:alpha ?|fx ?|[drz] ?|eos ?|sony a ?|a|α ?)\d{1,4}(?:[a-z][a-z0-9]*)?)\b/i;
export const otherNord = /\b(?:nord (?:stage|piano|lead|wave|grand)\d*|electro ?[1-689](?:d|hp|sw)?)\b/i;
export const otherKeyboard = new RegExp(otherNord.source + String.raw`|\b(?:(?:7 ?|73 ?)?sw(?: ?(?:61|73))?|61|hp ?61)\b`, 'i');
