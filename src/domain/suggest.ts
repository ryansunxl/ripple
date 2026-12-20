/**
 * Related-work suggestions (R5). Candidate search happens in Jira (JQL text
 * search); this module builds that JQL and scores the results with signals a
 * user can read ("shares keywords: export, format").
 */

import { keywordStems, significantWords, stem } from './keywords';

export interface IssueBasics {
  key: string;
  projectKey: string;
  summary: string;
  description: string;
  labels: string[];
  components: string[];
  fixVersions: string[];
  parentKey: string | null;
}

export interface ScoredCandidate {
  key: string;
  summary: string;
  score: number;
  signals: string[];
}

const jqlString = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** Words worth searching for, summary first. */
export function searchTerms(issue: Pick<IssueBasics, 'summary' | 'description'>, max = 6): string[] {
  const words = [...significantWords(issue.summary), ...significantWords(issue.description)];
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const w of words) {
    const s = stem(w);
    if (w.length < 4 || seen.has(s)) continue;
    seen.add(s);
    terms.push(w);
    if (terms.length >= max) break;
  }
  return terms;
}

/** JQL for candidate upstream items in other projects; null if there is nothing to search for. */
export function candidateJql(downstream: IssueBasics, projectKeys: string[], maxTerms = 6): string | null {
  const terms = searchTerms(downstream, maxTerms);
  const textClause = terms.map((t) => `text ~ ${jqlString(t)}`).join(' OR ');
  const extra: string[] = [];
  if (downstream.labels.length > 0) extra.push(`labels in (${downstream.labels.map(jqlString).join(', ')})`);
  const anyOf = [textClause, ...extra].filter(Boolean).join(' OR ');
  if (!anyOf) return null;
  const projects =
    projectKeys.length > 0 ? `project in (${projectKeys.map(jqlString).join(', ')}) AND ` : '';
  return `${projects}key != ${downstream.key} AND statusCategory != Done AND (${anyOf}) ORDER BY updated DESC`;
}

const intersect = (a: string[], b: string[]) => a.filter((x) => b.includes(x));

export function scoreCandidate(downstream: IssueBasics, candidate: IssueBasics): ScoredCandidate {
  const signals: string[] = [];
  let score = 0;

  const downStems = keywordStems(`${downstream.summary} ${downstream.description}`);
  const candSummaryStems = keywordStems(candidate.summary);
  const candAllStems = keywordStems(`${candidate.summary} ${candidate.description}`);
  const sharedWords = significantWords(`${downstream.summary} ${downstream.description}`).filter((w) => {
    const s = stem(w);
    return s.length >= 4 && downStems.has(s) && candAllStems.has(s);
  });
  if (sharedWords.length > 0) {
    const inSummary = sharedWords.filter((w) => candSummaryStems.has(stem(w))).length;
    score += sharedWords.length * 2 + inSummary;
    signals.push(`shares keywords: ${sharedWords.slice(0, 5).join(', ')}`);
  }

  const mentionRe = (key: string) => new RegExp(`\\b${key}\\b`);
  if (mentionRe(downstream.key).test(`${candidate.summary} ${candidate.description}`)) {
    score += 6;
    signals.push(`mentions ${downstream.key}`);
  } else if (mentionRe(candidate.key).test(`${downstream.summary} ${downstream.description}`)) {
    score += 6;
    signals.push(`${downstream.key} mentions it`);
  }

  const labels = intersect(downstream.labels, candidate.labels);
  if (labels.length > 0) {
    score += labels.length * 3;
    signals.push(`shared label: ${labels.join(', ')}`);
  }
  const components = intersect(downstream.components, candidate.components);
  if (components.length > 0) {
    score += components.length * 2;
    signals.push(`shared component: ${components.join(', ')}`);
  }
  const versions = intersect(downstream.fixVersions, candidate.fixVersions);
  if (versions.length > 0) {
    score += 2;
    signals.push(`same release: ${versions.join(', ')}`);
  }
  if (downstream.parentKey && downstream.parentKey === candidate.parentKey) {
    score += 4;
    signals.push(`same parent: ${candidate.parentKey}`);
  }

  return { key: candidate.key, summary: candidate.summary, score, signals };
}

export function rankCandidates(
  downstream: IssueBasics,
  candidates: IssueBasics[],
  options: { max?: number; minScore?: number; exclude?: Iterable<string> } = {},
): ScoredCandidate[] {
  const { max = 5, minScore = 3 } = options;
  const exclude = new Set(options.exclude ?? []);
  return candidates
    .filter((c) => c.key !== downstream.key && !exclude.has(c.key))
    .map((c) => scoreCandidate(downstream, c))
    .filter((c) => c.score >= minScore)
    .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key))
    .slice(0, max);
}
