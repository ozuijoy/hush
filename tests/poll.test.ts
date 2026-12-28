import { describe, expect, it } from 'vitest';
import { IDLE_PAUSE_MS, POLL_FAST, POLL_MAX, POLL_UNFOCUSED, effectiveDelay, nextPollDelay } from '../web/lib/useChat';

describe('聊天輪詢節奏', () => {
  it('有新訊息就回到 5 秒', () => {
    expect(nextPollDelay(POLL_MAX, true)).toBe(POLL_FAST);
    expect(POLL_FAST).toBe(5000);
  });

  it('沒動靜時逐步放慢，最多 30 秒', () => {
    let delay = POLL_FAST;
    const steps: number[] = [];
    for (let i = 0; i < 10; i += 1) {
      delay = nextPollDelay(delay, false);
      steps.push(delay);
    }
    expect(steps[0]).toBeGreaterThan(POLL_FAST);
    expect(steps.every((value, index) => index === 0 || value >= steps[index - 1])).toBe(true);
    expect(steps[steps.length - 1]).toBe(POLL_MAX);
    // 閒置不到一分鐘就降到 30 秒一次。
    const elapsed = [POLL_FAST, ...steps].reduce((sum, value, index) => (index < 4 ? sum + value : sum), 0);
    expect(elapsed).toBeLessThan(60_000);
  });

  it('視窗沒聚焦時至少 60 秒一次', () => {
    expect(effectiveDelay(POLL_FAST, { focused: true, idleMs: 0 })).toBe(POLL_FAST);
    expect(effectiveDelay(POLL_FAST, { focused: false, idleMs: 0 })).toBe(POLL_UNFOCUSED);
    expect(effectiveDelay(POLL_MAX, { focused: false, idleMs: 0 })).toBe(60000);
  });

  it('10 分鐘沒動作就暫停', () => {
    expect(IDLE_PAUSE_MS).toBe(600000);
    expect(effectiveDelay(POLL_MAX, { focused: true, idleMs: IDLE_PAUSE_MS - 1 })).toBe(POLL_MAX);
    expect(effectiveDelay(POLL_MAX, { focused: true, idleMs: IDLE_PAUSE_MS })).toBeNull();
    expect(effectiveDelay(POLL_FAST, { focused: false, idleMs: IDLE_PAUSE_MS * 3 })).toBeNull();
  });
});
