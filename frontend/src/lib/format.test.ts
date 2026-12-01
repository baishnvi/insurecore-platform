import { describe, expect, it } from 'vitest';
import { formatDate, formatDateTime, formatMoney, isoDate, titleCase } from '@/lib/format';

describe('formatting helpers', () => {
  it('formats Decimal money strings without floating point drift', () => {
    expect(formatMoney('17000.00')).toBe('$17,000.00');
    expect(formatMoney('0.10')).toBe('$0.10');
    expect(formatMoney(null)).toBe('—');
  });

  it('formats date-only strings in UTC without shifting the day', () => {
    expect(formatDate('2026-03-01')).toBe('01 Mar 2026');
    expect(formatDate(null)).toBe('—');
  });

  it('formats timestamps and falls back for invalid input', () => {
    expect(formatDateTime('2026-03-01T10:30:00.000Z')).toMatch(/2026/);
    expect(formatDateTime('not-a-date')).toBe('not-a-date');
  });

  it('builds stable ISO dates and readable labels', () => {
    expect(isoDate(0)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(titleCase('partially_approved')).toBe('Partially Approved');
  });
});
