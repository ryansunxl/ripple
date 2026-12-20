import { describe, expect, it } from 'vitest';
import { addDays, daysBetween, isDay, toDay, toDayOrNull } from '../dates';

describe('dates', () => {
  it('validates calendar days strictly', () => {
    expect(isDay('2027-01-30')).toBe(true);
    expect(isDay('2027-02-30')).toBe(false);
    expect(isDay('2027-1-3')).toBe(false);
    expect(isDay(20270130)).toBe(false);
  });

  it('converts datetimes to UTC days', () => {
    expect(toDay('2027-01-30')).toBe('2027-01-30');
    expect(toDay('2027-01-30T23:30:00.000-0800'.replace('-0800', '-08:00'))).toBe('2027-01-31');
    expect(toDay(new Date('2027-01-30T01:00:00Z'))).toBe('2027-01-30');
    expect(toDayOrNull('not a date')).toBeNull();
    expect(toDayOrNull(undefined)).toBeNull();
  });

  it('counts whole days across month and DST boundaries', () => {
    expect(daysBetween('2027-01-30', '2027-02-10')).toBe(11);
    expect(daysBetween('2027-02-10', '2027-01-30')).toBe(-11);
    expect(daysBetween('2027-03-13', '2027-03-15')).toBe(2);
    expect(addDays('2027-01-30', 2)).toBe('2027-02-01');
  });
});
