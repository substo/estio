/**
 * Exact quote anchors. A range is half-open and counts UTF-8 bytes of the stored source unit, matching
 * `studio.studio_knowledge_check_quote_anchor`. (Reading-level span offsets count code points instead.)
 * Matching is exact: no trimming, case folding or newline normalising. Overlapping matches count.
 */
export type QuoteRange = { occurrence: number; startByte: number; endByte: number };

export function quoteOccurrences(unitText: string, quote: string): QuoteRange[] {
  const body = Buffer.from(unitText, "utf8");
  const wanted = Buffer.from(quote, "utf8");
  const found: QuoteRange[] = [];
  if (wanted.length === 0) return found;
  for (let from = body.indexOf(wanted); from !== -1; from = body.indexOf(wanted, from + 1)) {
    found.push({ occurrence: found.length + 1, startByte: from, endByte: from + wanted.length });
  }
  return found;
}

/** The range of the nth (1-based) exact occurrence, or null when the unit does not hold that many. */
export const quoteRange = (unitText: string, quote: string, occurrence = 1): QuoteRange | null =>
  quoteOccurrences(unitText, quote)[occurrence - 1] ?? null;

/** True when the quote is exactly the bytes of the unit at the range. */
export function quoteMatchesRange(unitText: string, quote: string, startByte: number, endByte: number): boolean {
  const body = Buffer.from(unitText, "utf8");
  const wanted = Buffer.from(quote, "utf8");
  return wanted.length > 0 && Number.isInteger(startByte) && Number.isInteger(endByte) && startByte >= 0
    && endByte > startByte && endByte <= body.length && body.subarray(startByte, endByte).equals(wanted);
}

/** The exact text at a half-open UTF-8 byte range, or null when the range is empty, outside the unit or splits a character. */
export function textAtRange(unitText: string, startByte: number, endByte: number): string | null {
  const body = Buffer.from(unitText, "utf8");
  if (!Number.isInteger(startByte) || !Number.isInteger(endByte) || startByte < 0 || endByte <= startByte || endByte > body.length) return null;
  const slice = body.subarray(startByte, endByte);
  const text = slice.toString("utf8");
  return Buffer.from(text, "utf8").equals(slice) ? text : null;
}
