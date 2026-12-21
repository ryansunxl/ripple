/**
 * KVS custom entities reject '' for any attribute (EMPTY_PROPERTY_VALUE). The
 * in-memory fake store never builds records, so these mappers are tested here.
 */

import { describe, expect, it, vi } from 'vitest';
import type { Alert, Dependency } from '../../domain/types';

vi.mock('@forge/kvs', () => ({ kvs: {}, WhereConditions: {} }));

const { toAlertRecord, toDependencyRecord } = await import('../store');

const emptyValues = (record: object) =>
  Object.entries(record)
    .filter(([, v]) => v === '' || v === null || v === undefined)
    .map(([k]) => k);

describe('KVS records', () => {
  it('leaves out a missing program instead of storing ""', () => {
    const dep: Dependency = {
      id: 'd1',
      ownerAccountId: 'acc-pm',
      downstreamKey: 'TA-1',
      scope: { type: 'issue', value: 'TD-2' },
      needBy: '2027-01-30',
      need: 'Final export file format',
      createdAt: '2026-12-20T23:06:04.821Z',
    };
    const record = toDependencyRecord(dep);
    expect(emptyValues(record)).toEqual([]);
    expect(record).not.toHaveProperty('program');
    expect(record).toMatchObject({ downstreamKey: 'TA-1', scopeValue: 'TD-2', need: 'Final export file format' });
  });

  it('leaves out a null upstream key and an empty reason and quote', () => {
    const alert: Alert = {
      id: 'a1',
      dependencyId: 'd1',
      downstreamKey: 'TA-1',
      upstreamKey: null,
      type: 'impact',
      summary: 'TD-2 changed something this item needs.',
      reason: '',
      quote: '',
      impact: 'high',
      createdAt: '2026-12-20T23:06:04.821Z',
      dedupeKey: 'd1:impact:TD-2:abc',
      notified: true,
    };
    const record = toAlertRecord(alert);
    expect(emptyValues(record)).toEqual([]);
    expect(record).not.toHaveProperty('upstreamKey');
    expect(record).toMatchObject({ notified: true, impact: 'high' });
  });
});
