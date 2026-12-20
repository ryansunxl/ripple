/**
 * Keyword matching for the "possible impact" fallback (docs/architecture.md §6.3)
 * and for related-work suggestions. Deliberately simple and explainable: every
 * match can be shown to the user as "matched: export, format".
 */

const STOPWORDS = new Set(
  `a about above after again against all also am an and any are as at be because been before being
  below between both but by can could did do does doing done down during each few for from further
  get got had has have having he her here hers him his how i if in into is it its itself just let
  may me might more most must my no nor not now of off on once only or other our ours out over own
  per same she should so some such than that the their theirs them then there these they this those
  through to too under until up us very via was we were what when where which while who whom why
  will with would you your yours etc eg ie
  need needs needed final work item items ticket tickets issue issues team teams thing things
  please make made new use used using want wants like still yet one two`
    .split(/\s+/)
    .filter(Boolean),
);

/** A light stemmer, so "encoding", "encoded" and "encode" meet at "encod". */
export function stem(word: string): string {
  let w = word.toLowerCase();
  if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('es') && /(ss|x|ch|sh)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  if (w.length > 4 && w.endsWith('e')) w = w.slice(0, -1);
  return w;
}

/** Significant words in order of first appearance, lower-cased, stopwords removed. */
export function significantWords(text: string): string[] {
  const seen = new Set<string>();
  const words: string[] = [];
  for (const raw of text.toLowerCase().match(/[a-z][a-z0-9]+/g) ?? []) {
    if (raw.length < 3 || STOPWORDS.has(raw) || seen.has(raw)) continue;
    seen.add(raw);
    words.push(raw);
  }
  return words;
}

export function keywordStems(text: string): Set<string> {
  return new Set(significantWords(text).map(stem).filter((s) => s.length >= 3));
}

export interface KeywordMatch {
  /** The words from the need sentence that matched, as the user wrote them. */
  terms: string[];
  /** The sentence of the changed text that best shows the match. */
  snippet: string;
}

/**
 * Does `changedText` mention anything from the `need` sentence?
 * Returns null when nothing significant overlaps.
 */
export function findPossibleImpact(need: string, changedText: string): KeywordMatch | null {
  if (!need.trim() || !changedText.trim()) return null;
  const changed = keywordStems(changedText);
  const terms = significantWords(need).filter((w) => {
    const s = stem(w);
    return s.length >= 4 && changed.has(s);
  });
  if (terms.length === 0) return null;
  return { terms, snippet: snippetFor(changedText, terms) };
}

export function snippetFor(text: string, terms: string[], maxLength = 200): string {
  const stems = terms.map(stem);
  const sentences = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const hit =
    sentences.find((s) => significantWords(s).some((w) => stems.includes(stem(w)))) ?? sentences[0] ?? '';
  return hit.length > maxLength ? `${hit.slice(0, maxLength - 1)}…` : hit;
}
