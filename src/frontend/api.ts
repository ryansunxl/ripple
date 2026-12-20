import { invoke } from '@forge/bridge';

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

/** Calls a resolver and unwraps its { ok, data | error } envelope. */
export async function call<T>(name: string, payload: Record<string, unknown> = {}): Promise<T> {
  // Without metadata, invoke resolves to the resolver's return value itself.
  const result = (await invoke<Result<T>>(name, payload)) as Result<T> | undefined;
  if (!result) throw new Error('No response from Ripple.');
  if (!result.ok) throw new Error(result.error);
  return result.data;
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const STATUS_LABEL: Record<string, string> = {
  late: 'Late',
  atRisk: 'At risk',
  unknown: 'Unknown',
  onTrack: 'On track',
  done: 'Done',
};

export const STATUS_APPEARANCE = {
  late: 'removed',
  atRisk: 'moved',
  unknown: 'default',
  onTrack: 'success',
  done: 'success',
} as const;

export const REASON_LABEL: Record<string, string> = {
  late: 'past the need-by date',
  slackLow: 'little slack left',
  blocked: 'blocked',
  notScheduled: 'not scheduled',
  stale: 'gone quiet',
};

export const ALERT_LABEL: Record<string, string> = {
  blocked: 'Blocked',
  slip: 'Schedule',
  stale: 'Quiet',
  notScheduled: 'Not scheduled',
  delivered: 'Delivered',
  recovered: 'Recovered',
  impact: 'Impact',
  possibleImpact: 'Possible impact',
};

export function slackText(slackDays: number | null | undefined): string {
  if (slackDays === null || slackDays === undefined) return 'no forecast yet';
  if (slackDays < 0) return `${-slackDays} day${slackDays === -1 ? '' : 's'} late`;
  return `${slackDays} day${slackDays === 1 ? '' : 's'} of slack`;
}

export function inDays(days: number): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}
