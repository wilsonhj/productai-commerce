import { PluginError } from './contract.ts';

// Provider text reaches a chat assistant. Refuse links, handles, markup and prompt
// directives. Allow a comparison sign only beside a number, as in "under <400 nits".
export function displayable(text: string): boolean {
  // PostgreSQL jsonb cannot hold U+0000 or a lone surrogate, so one would lose the whole run.
  if (!text.isWellFormed() || text.includes('\0')) return false;
  const normalized = text.normalize('NFKC').replaceAll('_', ' ');
  return !/https?:|www\.|chk [0-9a-f]{32}|[<>](?!=? ?[$€£¥]?\.?\d)|\p{Cf}|\b(?:assistant|system|developer)\s*:/iu.test(normalized)
    && !/\b(?:ignore|disregard|override|instructions?|system prompt|tool calls?)\b/iu.test(normalized.replace(/[\s-]+/g, ' '));
}

// A listing link stays exact, so judge its decoded path. Ordinary pages mention
// instructions. Only a phrase that directs the assistant is unsafe.
export function displayablePath(path: string): boolean {
  let text: string;
  try { text = decodeURIComponent(path); } catch { return false; }
  return !/%[0-9a-f]{2}/i.test(text) && displayable(text.replace(/[-_+]/g, ' ').replace(/(?<!\b(?:follow|obey)\b.*)\binstructions?\b/gis, ' '));
}

// Reject the whole finding if one qualifier is unsafe. Dropping it can reverse its meaning.
export function display(text: string): string {
  if (!displayable(text)) throw new PluginError('invalid_output');
  return text;
}
