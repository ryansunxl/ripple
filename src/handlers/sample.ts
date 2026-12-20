/**
 * "Load sample program" (requirements H1): creates the demo story in two
 * projects the admin picks, so a judge sees real alerts within minutes.
 * Uses fictional names only.
 */

import { textToAdf } from '../domain/adf';
import { addDays, toDay } from '../domain/dates';
import type { ForgeJira } from '../infra/jira';
import { followWork, UserError } from '../services/dependencies';
import type { Services } from '../services/ports';

export const SAMPLE_NEED = 'Final export file format: fields and encoding';
const SAMPLE_PROGRAM = 'Northwind (sample)';

/* eslint-disable @typescript-eslint/no-explicit-any -- createmeta JSON. */
type Json = any;

function pickTypes(types: Json[]) {
  const standard = types.filter((t) => !t.subtask && (t.hierarchyLevel ?? 0) === 0);
  const epic = types.find((t) => t.hierarchyLevel === 1) ?? types.find((t) => /^epic$/i.test(t.name));
  const task =
    standard.find((t) => /^task$/i.test(t.name)) ?? standard.find((t) => /^story$/i.test(t.name)) ?? standard[0];
  return { epic, task };
}

export interface SampleResult {
  upstreamEpic: string;
  upstreamSpec: string;
  upstreamMapping: string;
  downstream: string;
  needBy: string;
  notes: string[];
  script: string[];
}

export async function loadSampleProgram(
  s: Services,
  asUser: ForgeJira,
  input: { ownerAccountId: string; downstreamProjectKey: string; upstreamProjectKey: string },
): Promise<SampleResult> {
  const down = input.downstreamProjectKey.trim().toUpperCase();
  const up = input.upstreamProjectKey.trim().toUpperCase();
  if (!down || !up || down === up) throw new UserError('Pick two different projects.');

  const upTypes = pickTypes(await asUser.issueTypes(up));
  const downTypes = pickTypes(await asUser.issueTypes(down));
  if (!upTypes.epic || !upTypes.task) throw new UserError(`${up} needs Epic and Task (or Story) work types.`);
  if (!downTypes.task) throw new UserError(`${down} needs a Task or Story work type.`);

  const today = toDay(s.clock.now());
  const needBy = addDays(today, 30);
  const specDue = addDays(today, 20);
  const notes: string[] = [];

  const upstreamEpic = await asUser.createIssue({
    project: { key: up },
    issuetype: { id: upTypes.epic.id },
    summary: 'Fulcrum discovery: statement export (Ripple sample)',
    description: textToAdf('Discovery for the statement export the Northwind team consumes. Not groomed yet.'),
  });
  const upstreamSpec = await asUser.createIssue({
    project: { key: up },
    issuetype: { id: upTypes.task.id },
    parent: { key: upstreamEpic },
    summary: 'Define export file spec',
    description: textToAdf('Decide the statement export file format: fields, ordering and encoding.'),
  });
  try {
    await asUser.updateFields(upstreamSpec, { duedate: specDue });
  } catch {
    notes.push(`Couldn't set a due date on ${upstreamSpec} (Due date may not be on its edit screen). Set it by hand.`);
  }
  const upstreamMapping = await asUser.createIssue({
    project: { key: up },
    issuetype: { id: upTypes.task.id },
    parent: { key: upstreamEpic },
    summary: 'Draft field mapping for statements',
  });
  const downstream = await asUser.createIssue({
    project: { key: down },
    issuetype: { id: downTypes.task.id },
    summary: 'Build statement export parser (Ripple sample)',
    description: textToAdf('Parse the Fulcrum statement export file into Northwind statements.'),
  });

  await followWork(s, asUser, {
    ownerAccountId: input.ownerAccountId,
    downstreamKey: downstream,
    scope: { type: 'epic', value: upstreamEpic },
    needBy,
    need: SAMPLE_NEED,
    program: SAMPLE_PROGRAM,
  });

  return {
    upstreamEpic,
    upstreamSpec,
    upstreamMapping,
    downstream,
    needBy,
    notes,
    script: [
      `Open ${downstream}: the Ripple panel shows the dependency on ${upstreamEpic} (need by ${needBy}).`,
      `Set the due date of ${upstreamSpec} to ${addDays(needBy, 11)}. Within about 3 minutes ${downstream} gets an @mention: 11 days late.`,
      `Comment on ${upstreamSpec}: "Heads up: switching the export to fixed-width." The ${downstream} panel shows a possible impact: click "Ask Ripple to check" for an AI opinion. (With the Automation rule connected, an AI verdict appears instead.)`,
      `Open ${upstreamSpec}: "Depends on this item" lists ${downstream}.`,
      `Click "Ask Ripple" and ask: "What's at risk for ${SAMPLE_PROGRAM}?"`,
    ],
  };
}
