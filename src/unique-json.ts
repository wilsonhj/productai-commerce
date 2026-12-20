// JSON.parse silently keeps the last duplicate key. A valid JSON object has one
// unquoted colon per surviving property, even if a key uses a Unicode escape.
export function readUniqueJson(body: string, visit?: (obj: Record<string, unknown>) => void): unknown {
  let properties = 0;
  let data: unknown;
  try {
    data = JSON.parse(body, (_, value) => {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const size = Object.keys(value).length;
        properties += size;
        if (size > 1) visit?.(value);
      }
      return value;
    });
  } catch {
    return undefined;
  }
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    if (quoted && body[i] === '\\') i++;
    else if (body[i] === '"') quoted = !quoted;
    else if (!quoted && body[i] === ':' && --properties < 0) throw new Error('Ambiguous JSON');
  }
  return data;
}
