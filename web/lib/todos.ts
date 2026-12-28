/**
 * 待辦到期狀態：依使用者裝置的當地日期判斷，伺服器不需要排程。
 */
export type DueState = 'overdue' | 'today' | 'soon' | 'later';

/** 當地日期的 YYYY-MM-DD（不能用 toISOString，那是 UTC）。 */
export function localDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function dayNumber(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

/** 到期日與今天相差幾天（負數代表已過期）。 */
export function daysUntil(dueDate: string, today: string = localDateKey()): number {
  return dayNumber(dueDate) - dayNumber(today);
}

export function dueState(dueDate: string | null, today: string = localDateKey()): DueState | null {
  if (!dueDate) return null;
  const diff = daysUntil(dueDate, today);
  if (diff < 0) return 'overdue';
  if (diff === 0) return 'today';
  if (diff <= 3) return 'soon';
  return 'later';
}

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

export function formatDue(dueDate: string, today: string = localDateKey()): string {
  const diff = daysUntil(dueDate, today);
  if (diff === 0) return '今天到期';
  if (diff === 1) return '明天到期';
  if (diff === -1) return '昨天到期・已逾期';
  if (diff < 0) return `逾期 ${-diff} 天`;
  const [y, m, d] = dueDate.split('-').map(Number);
  const weekday = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  const sameYear = y === Number(today.slice(0, 4));
  return `${sameYear ? '' : `${y}/`}${m}/${d}（${weekday}）到期`;
}
