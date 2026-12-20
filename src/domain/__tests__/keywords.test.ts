import { describe, expect, it } from 'vitest';
import { findPossibleImpact, significantWords, snippetFor, stem } from '../keywords';

const NEED = 'Final export file format: fields and encoding';

describe('keywords', () => {
  it('stems common inflections to the same root', () => {
    expect(stem('encoding')).toBe(stem('encoded'));
    expect(stem('encode')).toBe(stem('encoding'));
    expect(stem('formats')).toBe('format');
    expect(stem('stories')).toBe('story');
  });

  it('drops stopwords and short words', () => {
    expect(significantWords('We need the final API spec by Friday')).toEqual(['api', 'spec', 'friday']);
  });

  it('flags a change that touches the need (demo: switching export format)', () => {
    const match = findPossibleImpact(NEED, 'Heads up: switching the export to fixed-width. Will update the spec.');
    expect(match?.terms).toEqual(['export']);
    expect(match?.snippet).toBe('Heads up: switching the export to fixed-width.');
  });

  it('matches across inflections', () => {
    expect(findPossibleImpact(NEED, 'The file is now encoded as UTF-16')?.terms).toEqual(['file', 'encoding']);
  });

  it('ignores an unrelated change', () => {
    expect(findPossibleImpact(NEED, 'Moved standup to 10am on Thursdays')).toBeNull();
    expect(findPossibleImpact('', 'anything')).toBeNull();
  });

  it('truncates long snippets', () => {
    const long = `export ${'x'.repeat(300)}`;
    expect(snippetFor(long, ['export'], 50)).toHaveLength(50);
  });
});
