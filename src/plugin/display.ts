import { PluginError } from './contract.ts';

// Provider text reaches a chat assistant. Refuse links, handles, markup and prompt
// directives. Allow a comparison sign only beside a number, as in "under <400 nits".
export function displayable(text: string): boolean {
  const normalized = text.normalize('NFKC');
  return !/https?:|www\.|chk_[0-9a-f]{32}|[<>](?!=? ?[$€£¥]?\.?\d)|\p{Cf}|\b(?:assistant|system|developer)\s*:/iu.test(normalized)
    && !/\b(?:ignore|disregard|override|instructions?|system prompt|tool calls?)\b/iu.test(normalized);
}

// Reject the whole finding if one qualifier is unsafe. Dropping it can reverse its meaning.
export function display(text: string): string {
  if (!displayable(text)) throw new PluginError('invalid_output');
  return text;
}
