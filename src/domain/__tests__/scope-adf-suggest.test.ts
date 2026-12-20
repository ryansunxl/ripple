import { describe, expect, it } from 'vitest';
import { adfToText, alertCommentAdf } from '../adf';
import { scopeContainsJql, scopeCoversLocally, scopeJql, stripOrderBy, validateScope } from '../scope';
import { candidateJql, rankCandidates, type IssueBasics } from '../suggest';

describe('scope', () => {
  it('builds JQL per scope type', () => {
    expect(scopeJql({ type: 'issue', value: 'FUL-14' })).toBe('key = FUL-14');
    expect(scopeJql({ type: 'epic', value: 'FUL-1' })).toBe('key = FUL-1 OR parent = FUL-1');
    expect(scopeJql({ type: 'jql', value: 'project = FUL ORDER BY rank' })).toBe('(project = FUL)');
    expect(scopeJql({ type: 'confluencePage', value: '123' })).toBeNull();
    expect(scopeContainsJql({ type: 'jql', value: 'labels = x' }, 'FUL-2')).toBe('((labels = x)) AND key = FUL-2');
  });

  it('validates scope values', () => {
    expect(validateScope({ type: 'epic', value: 'FUL-1' })).toBeNull();
    expect(validateScope({ type: 'epic', value: 'ful 1' })).toMatch(/not a work item key/);
    expect(validateScope({ type: 'jql', value: 'ORDER BY created' })).toMatch(/empty/);
    expect(stripOrderBy('a = 1 order by b')).toBe('a = 1');
  });

  it('answers membership locally for issue and epic scopes only', () => {
    expect(scopeCoversLocally({ type: 'epic', value: 'FUL-1' }, { key: 'FUL-9', parentKey: 'FUL-1' })).toBe(true);
    expect(scopeCoversLocally({ type: 'issue', value: 'FUL-1' }, { key: 'FUL-9', parentKey: 'FUL-1' })).toBe(false);
    expect(scopeCoversLocally({ type: 'jql', value: 'x' }, { key: 'FUL-9', parentKey: null })).toBeNull();
  });
});

describe('adf', () => {
  it('flattens ADF comment bodies to text', () => {
    const body = {
      type: 'doc',
      version: 1,
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Switching export' }, { type: 'hardBreak' }, { type: 'text', text: 'to fixed-width' }] },
        { type: 'paragraph', content: [{ type: 'mention', attrs: { text: '@Dana' } }] },
      ],
    };
    expect(adfToText(body)).toBe('Switching export\nto fixed-width\n@Dana\n');
    expect(adfToText('plain')).toBe('plain');
    expect(adfToText(null)).toBe('');
  });

  it('keeps minimal comments free of upstream details', () => {
    const doc = alertCommentAdf({
      ownerAccountId: 'acc-1',
      upstreamKey: 'FUL-14',
      type: 'slip',
      summary: 'Forecast moved to 2027-02-10, 11 days after the need-by date.',
      detail: 'minimal',
    });
    const text = adfToText(doc);
    expect(text).toContain('FUL-14 has a schedule change');
    expect(text).not.toContain('2027-02-10');
    expect(doc.content[0]?.content?.[0]).toEqual({ type: 'mention', attrs: { id: 'acc-1' } });
  });

  it('includes the summary in full mode', () => {
    const doc = alertCommentAdf({ ownerAccountId: 'a', upstreamKey: null, type: 'slip', summary: 'S1.', detail: 'full' });
    expect(adfToText(doc)).toContain('Ripple: S1.');
  });
});

describe('suggest', () => {
  const basics = (o: Partial<IssueBasics>): IssueBasics => ({
    key: 'X-1',
    projectKey: 'X',
    summary: '',
    description: '',
    labels: [],
    components: [],
    fixVersions: [],
    parentKey: null,
    ...o,
  });
  const downstream = basics({
    key: 'NW-88',
    projectKey: 'NW',
    summary: 'Build statement export parser',
    description: 'Parse the Fulcrum export file into statements.',
    labels: ['northwind'],
  });

  it('builds candidate JQL with escaped terms and project filter', () => {
    expect(candidateJql(downstream, ['FUL'])).toBe(
      'project in ("FUL") AND key != NW-88 AND statusCategory != Done AND (text ~ "build" OR text ~ "statement" OR text ~ "export" OR text ~ "parser" OR text ~ "parse" OR text ~ "fulcrum" OR labels in ("northwind")) ORDER BY updated DESC',
    );
    expect(candidateJql(basics({ summary: 'a b' }), [])).toBeNull();
  });

  it('ranks the file-spec ticket first (requirements R5 acceptance)', () => {
    const ranked = rankCandidates(downstream, [
      basics({ key: 'FUL-14', summary: 'Define export file spec', description: 'Statement export layout', parentKey: 'FUL-1' }),
      basics({ key: 'FUL-20', summary: 'Set up CI pipeline' }),
      basics({ key: 'FUL-21', summary: 'Export dashboard for ops', labels: ['northwind'] }),
    ]);
    expect(ranked.map((r) => r.key)).toEqual(['FUL-14', 'FUL-21']);
    expect(ranked[0]?.signals[0]).toMatch(/^shares keywords: .*export/);
  });

  it('excludes dismissed or already-followed keys', () => {
    const ranked = rankCandidates(downstream, [basics({ key: 'FUL-14', summary: 'Define export file spec statement' })], {
      exclude: ['FUL-14'],
    });
    expect(ranked).toEqual([]);
  });
});
