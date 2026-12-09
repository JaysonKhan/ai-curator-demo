/** Shorter fragments match by chance too easily to count as evidence. */
const MIN_FRAGMENT_CHARS = 5;

/** Words only: case, ё/е, punctuation, quotation marks and spacing do not decide whether the student wrote it. */
function words(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll("ё", "е")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * Whether `quote` is really in `answer`: the check that keeps the model from inventing evidence. Whole words must
 * match; a quote stitched with an ellipsis passes when every fragment appears, in that order.
 */
export function quoteFound(answer: string, quote: string): boolean {
  // NFKC turns "…" into "...", so one split covers both spellings.
  const fragments = quote
    .normalize("NFKC")
    .split(/\.{3,}/)
    .map(words)
    .filter((f) => f.length > 0);
  if (fragments.length === 0 || fragments.some((f) => f.length < MIN_FRAGMENT_CHARS)) return false;

  // Spaces around both sides make the search match whole words only.
  const haystack = ` ${words(answer)} `;
  let from = 0;
  for (const fragment of fragments) {
    const needle = ` ${fragment} `;
    const at = haystack.indexOf(needle, from);
    if (at === -1) return false;
    from = at + needle.length - 1;
  }
  return true;
}
