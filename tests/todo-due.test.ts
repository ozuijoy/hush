import { describe, expect, it } from 'vitest';
import { daysUntil, dueState, formatDue, localDateKey } from '../web/lib/todos';

describe('待辦到期判斷（前端，依當地日期）', () => {
  it('localDateKey 用當地日期而不是 UTC', () => {
    expect(localDateKey(new Date(2026, 11, 31, 23, 30))).toBe('2026-12-31');
    expect(localDateKey(new Date(2027, 0, 1, 0, 5))).toBe('2027-01-01');
  });

  it('跨月、跨年天數正確', () => {
    expect(daysUntil('2027-01-02', '2026-12-30')).toBe(3);
    expect(daysUntil('2026-02-28', '2026-03-01')).toBe(-1);
  });

  it('狀態分級', () => {
    const today = '2026-12-28';
    expect(dueState(null, today)).toBeNull();
    expect(dueState('2026-12-27', today)).toBe('overdue');
    expect(dueState('2026-12-28', today)).toBe('today');
    expect(dueState('2026-12-31', today)).toBe('soon');
    expect(dueState('2027-01-01', today)).toBe('later');
  });

  it('顯示文字', () => {
    const today = '2026-12-28';
    expect(formatDue('2026-12-28', today)).toBe('今天到期');
    expect(formatDue('2026-12-29', today)).toBe('明天到期');
    expect(formatDue('2026-12-25', today)).toBe('逾期 3 天');
    expect(formatDue('2026-12-31', today)).toBe('12/31（四）到期');
    expect(formatDue('2027-01-05', today)).toBe('2027/1/5（二）到期');
  });
});
