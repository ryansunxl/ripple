/** Daily `scheduledTrigger`: time alone can make work stale or not-scheduled-too-close. */

import { appServices } from '../infra/runtime';
import { evaluateAll } from '../services/events';

/** Leave headroom under the function's timeoutSeconds (300 in manifest.yml). */
const BUDGET_MS = 240_000;

export async function dailyHandler(): Promise<void> {
  const s = appServices();
  const result = await evaluateAll(s, BUDGET_MS);
  s.log('Daily evaluation', result);
}
