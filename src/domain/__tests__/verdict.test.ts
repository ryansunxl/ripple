import { describe, expect, it } from 'vitest';
import { describeDependents, EMPTY_BODY, parseVerdictPayload } from '../verdict';

const VERDICT = {
  issueKey: 'FUL-14',
  verdicts: [
    { downstreamKey: 'NW-88', impact: 'high', reason: 'The export format changes.', quote: 'switching to fixed-width' },
  ],
};

describe('parseVerdictPayload', () => {
  it('explains an empty body, which means the agent step returned no text', () => {
    expect(parseVerdictPayload('')).toEqual({ ok: false, error: EMPTY_BODY });
    expect(parseVerdictPayload('  \n')).toEqual({ ok: false, error: EMPTY_BODY });
  });

  it('accepts the verdict object directly', () => {
    const r = parseVerdictPayload(JSON.stringify(VERDICT));
    expect(r).toEqual({ ok: true, value: VERDICT });
  });

  it('accepts a wrapper whose agentResponse is a fenced JSON string', () => {
    const body = JSON.stringify({
      issueKey: 'FUL-14',
      agentResponse: 'Here you go:\n```json\n' + JSON.stringify({ verdicts: VERDICT.verdicts }) + '\n```',
    });
    const r = parseVerdictPayload(body);
    expect(r.ok && r.value.verdicts[0]?.impact).toBe('high');
  });

  it('accepts a wrapper whose agentResponse is an object', () => {
    const r = parseVerdictPayload(JSON.stringify({ agentResponse: VERDICT }));
    expect(r.ok && r.value.issueKey).toBe('FUL-14');
  });

  it('drops malformed verdicts but keeps valid ones', () => {
    const r = parseVerdictPayload(
      JSON.stringify({
        issueKey: 'ful-14',
        verdicts: [
          { downstreamKey: 'not a key', impact: 'high' },
          { downstreamKey: 'NW-88', impact: 'catastrophic' },
          { downstreamKey: 'nw-89', impact: 'MEDIUM', reason: 'r'.repeat(500) },
        ],
      }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.issueKey).toBe('FUL-14');
    expect(r.value.verdicts).toHaveLength(1);
    expect(r.value.verdicts[0]).toMatchObject({ downstreamKey: 'NW-89', impact: 'medium', quote: '' });
    expect(r.value.verdicts[0]?.reason).toHaveLength(300);
  });

  it('rejects bodies without an issue key or verdicts', () => {
    expect(parseVerdictPayload('nonsense').ok).toBe(false);
    expect(parseVerdictPayload(JSON.stringify({ verdicts: [] })).ok).toBe(false);
    expect(parseVerdictPayload(JSON.stringify({ issueKey: 'FUL-1' })).ok).toBe(false);
  });
});

describe('describeDependents', () => {
  it('lists each dependent with its need-by date and need on one line', () => {
    const text = describeDependents([
      { downstreamKey: 'NW-88', needBy: '2027-01-15', need: 'The export\n  as CSV,\tUTF-8' },
      { downstreamKey: 'NW-89', needBy: '', need: '' },
    ]);
    expect(text).toBe('- NW-88 needs by 2027-01-15: The export as CSV, UTF-8\n- NW-89 needs: (no need stated)');
  });

  it('tells the agent to return no verdicts when nothing depends on the item', () => {
    expect(describeDependents([])).toMatch(/empty verdicts list/);
  });

  it('caps long needs and long lists', () => {
    const rows = Array.from({ length: 40 }, (_, i) => ({ downstreamKey: `NW-${i + 1}`, needBy: '', need: 'x'.repeat(1000) }));
    const lines = describeDependents(rows).split('\n');
    expect(lines).toHaveLength(25);
    expect(lines[0]!.length).toBeLessThan(450);
  });
});
