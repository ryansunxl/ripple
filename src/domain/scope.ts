import type { Scope } from './types';

export const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-[1-9]\d*$/;

const MAX_JQL = 2000;

/** Removes a trailing ORDER BY so the JQL can be wrapped in parentheses and extended. */
export function stripOrderBy(jql: string): string {
  return jql.replace(/\border\s+by\b[\s\S]*$/i, '').trim();
}

/** Returns an error message, or null when the scope is valid. */
export function validateScope(scope: Scope): string | null {
  const value = scope.value.trim();
  switch (scope.type) {
    case 'issue':
    case 'epic':
      return ISSUE_KEY.test(value) ? null : `"${value}" is not a work item key (like FUL-1).`;
    case 'jql':
      if (!stripOrderBy(value)) return 'The JQL filter is empty.';
      if (value.length > MAX_JQL) return `The JQL filter is longer than ${MAX_JQL} characters.`;
      return null;
    case 'confluencePage':
      return /^\d+$/.test(value) ? null : 'Use the numeric Confluence page id.';
  }
}

/** JQL selecting every Jira work item in the scope, or null for non-Jira scopes. */
export function scopeJql(scope: Scope): string | null {
  const value = scope.value.trim();
  switch (scope.type) {
    case 'issue':
      return `key = ${value}`;
    case 'epic':
      // The epic itself plus its children: the epic's own due date counts too.
      return `key = ${value} OR parent = ${value}`;
    case 'jql':
      return `(${stripOrderBy(value)})`;
    case 'confluencePage':
      return null;
  }
}

/** JQL that returns `issueKey` only if it is inside the scope. */
export function scopeContainsJql(scope: Scope, issueKey: string): string | null {
  const base = scopeJql(scope);
  return base === null ? null : `(${base}) AND key = ${issueKey}`;
}

/**
 * Cheap membership test without a Jira call, for issue and epic scopes.
 * Returns null when it can't tell (JQL and Confluence scopes).
 */
export function scopeCoversLocally(
  scope: Scope,
  issue: { key: string; parentKey: string | null },
): boolean | null {
  const value = scope.value.trim();
  switch (scope.type) {
    case 'issue':
      return issue.key === value;
    case 'epic':
      return issue.key === value || issue.parentKey === value;
    default:
      return null;
  }
}

export function describeScope(scope: Scope): string {
  switch (scope.type) {
    case 'issue':
      return scope.value;
    case 'epic':
      return `${scope.value} and its child work items`;
    case 'jql':
      return `JQL: ${scope.value}`;
    case 'confluencePage':
      return `Confluence page ${scope.value}`;
  }
}
