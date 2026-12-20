import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { AGENT_RULE_PROMPT, CONTEXT_QUERY, CONTEXT_SMART_VALUE, RULE_AGENT_KEY, RULE_AGENT_NAME, ruleSteps } from '../rule';

describe('the Automation rule', () => {
  it('gives the agent the dependents in the prompt instead of asking it to call an action (ROVO-1148)', () => {
    expect(AGENT_RULE_PROMPT).toContain(CONTEXT_SMART_VALUE);
    expect(AGENT_RULE_PROMPT).toMatch(/do not call any actions/i);
    expect(AGENT_RULE_PROMPT).not.toMatch(/\bcall the\b/i);
  });

  it('fetches the dependents before the agent step and posts the verdict after it', () => {
    const steps = ruleSteps('https://example.test/hook', 'x-ripple-secret');
    const get = steps.findIndex((s) => s.includes(`URL: https://example.test/hook${CONTEXT_QUERY}.`) && s.includes('Method: GET'));
    const agent = steps.findIndex((s) => s.includes('Use Rovo agent'));
    const post = steps.findIndex((s) => s.includes('URL: https://example.test/hook.') && s.includes('Method: POST'));
    // Jira's default body is Empty: the step must say to switch it, or Ripple gets nothing.
    expect(steps[post]).toMatch(/"Custom data".*\{\{agentResponse\}\}/);
    expect(get).toBeGreaterThan(-1);
    expect(get).toBeLessThan(agent);
    expect(agent).toBeLessThan(post);
  });

  it('uses the agent with no actions, so it has nothing to call (ROVO-1148)', () => {
    const steps = ruleSteps('https://example.test/hook', 'x-ripple-secret');
    expect(steps.find((s) => s.includes('Use Rovo agent'))).toContain(RULE_AGENT_NAME);
    const manifest = readFileSync('manifest.yml', 'utf8');
    const block = manifest.slice(manifest.indexOf(`key: ${RULE_AGENT_KEY}`)).split(/\n    - key: |\n\n/)[0]!;
    expect(block).toContain(`name: ${RULE_AGENT_NAME}`);
    expect(block).not.toMatch(/actions:/);
  });
});
