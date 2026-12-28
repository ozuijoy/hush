import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import type { Message, PinnedMessage, TodoBrief } from './types';

/**
 * 輪詢節奏：有新訊息或自己剛操作時 5 秒，之後沒動靜就逐步放慢到 30 秒；
 * 分頁隱藏時完全停止，回到分頁、聚焦或打字時立刻抓一次並恢復快速。
 * 視窗不在前景（看得到但沒聚焦）時至少 60 秒一次；
 * 10 分鐘沒有任何滑鼠、鍵盤、觸控動作就暫停，一有動作馬上抓一次再恢復。
 * 每次輪詢都是一次伺服器函式呼叫，所以開著不管的分頁要盡量少打。
 */
export const POLL_FAST = 5000;
export const POLL_MAX = 30000;
export const POLL_UNFOCUSED = 60000;
export const IDLE_PAUSE_MS = 10 * 60 * 1000;

/** 這次要等多久；回傳 null 代表閒置太久，暫停輪詢。 */
export function effectiveDelay(
  delay: number,
  { focused, idleMs }: { focused: boolean; idleMs: number },
): number | null {
  if (idleMs >= IDLE_PAUSE_MS) return null;
  return focused ? delay : Math.max(delay, POLL_UNFOCUSED);
}

export function nextPollDelay(current: number, gotNew: boolean): number {
  if (gotNew) return POLL_FAST;
  return Math.min(Math.round(current * 1.6), POLL_MAX);
}

function sortMessages(list: Message[]): Message[] {
  return [...list].sort((a, b) => {
    if (a.createdAt !== b.createdAt) return a.createdAt.localeCompare(b.createdAt);
    return a.id.localeCompare(b.id, undefined, { numeric: true });
  });
}

export function useChat() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [pinned, setPinned] = useState<PinnedMessage | null>(null);
  const [todos, setTodos] = useState<TodoBrief | null>(null);
  const cursor = useRef('0');
  const wakeRef = useRef<(fetchNow?: boolean) => void>(() => {});
  const inFlight = useRef(false);

  const merge = useCallback((incoming: Message[]) => {
    if (!incoming.length) return;
    setMessages((previous) => {
      const map = new Map(previous.map((message) => [message.id, message]));
      for (const message of incoming) {
        const existing = map.get(message.id);
        map.set(message.id, existing ? { ...existing, ...message, pending: false } : message);
      }
      return sortMessages([...map.values()]);
    });
  }, []);

  const poll = useCallback(async (): Promise<boolean> => {
    if (inFlight.current) return false;
    inFlight.current = true;
    let gotNew = false;
    try {
      const response = await api.messages(cursor.current === '0' ? undefined : cursor.current);
      if (response.messages.length) {
        merge(response.messages);
        gotNew = cursor.current !== '0';
      }
      setPinned(response.pinned ?? null);
      if (response.todos) setTodos(response.todos);
      if (cursor.current === '0') setHasMore(response.messages.length >= 80);
      cursor.current = response.lastId;
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '無法載入訊息。');
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
    return gotNew;
  }, [merge]);

  const delay = useRef(POLL_FAST);
  const timer = useRef<number | null>(null);

  const lastActivity = useRef(Date.now());
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);

  const schedule = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    if (document.visibilityState !== 'visible') return;
    const wait = effectiveDelay(delay.current, {
      focused: document.hasFocus(),
      idleMs: Date.now() - lastActivity.current,
    });
    if (wait === null) {
      pausedRef.current = true;
      setPaused(true);
      return;
    }
    timer.current = window.setTimeout(async () => {
      timer.current = null;
      const gotNew = await poll();
      delay.current = nextPollDelay(delay.current, gotNew);
      schedule();
    }, wait);
  }, [poll]);

  /** 使用者有動作（回到分頁、送出、打字）：馬上恢復快速輪詢。 */
  const wake = useCallback(
    (fetchNow = true) => {
      lastActivity.current = Date.now();
      if (pausedRef.current) {
        pausedRef.current = false;
        setPaused(false);
        delay.current = POLL_FAST;
        void poll();
        schedule();
        return;
      }
      const wasSlow = delay.current > POLL_FAST;
      // 已經是快速節奏就不要重排計時器，否則連續打字會讓輪詢一直被往後推。
      if (!wasSlow && timer.current !== null) return;
      delay.current = POLL_FAST;
      if (fetchNow && wasSlow) void poll();
      schedule();
    },
    [poll, schedule],
  );

  useEffect(() => {
    void poll().then(() => schedule());
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        lastActivity.current = Date.now();
        pausedRef.current = false;
        setPaused(false);
        delay.current = POLL_FAST;
        void poll();
        schedule();
      } else if (timer.current !== null) {
        window.clearTimeout(timer.current);
        timer.current = null;
      }
    };
    const onFocus = () => wake();
    // 只記錄有人在用：暫停中才喚醒，平常只更新時間，不重排計時器。
    let lastMark = 0;
    const onActivity = () => {
      const now = Date.now();
      if (pausedRef.current) {
        wake();
        return;
      }
      if (now - lastMark > 5000) {
        lastMark = now;
        lastActivity.current = now;
      }
    };
    const activityEvents = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    for (const name of activityEvents) window.addEventListener(name, onActivity, { passive: true });
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
      for (const name of activityEvents) window.removeEventListener(name, onActivity);
    };
  }, [poll, schedule, wake]);

  wakeRef.current = wake;

  const loadOlder = useCallback(async () => {
    const oldest = messages[0];
    if (!oldest) return;
    try {
      const response = await api.messagesBefore(oldest.id);
      merge(response.messages);
      setHasMore(response.messages.length >= 60);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '無法載入更早的訊息。');
    }
  }, [messages, merge]);

  const send = useCallback(async (text: string, author: { id: string; name: string; color: string }) => {
    const tempId = `tmp-${Date.now()}`;
    const optimistic: Message = {
      id: tempId,
      kind: 'text',
      body: text,
      deleted: false,
      createdAt: new Date().toISOString(),
      author,
      file: null,
      pending: true,
    };
    setMessages((previous) => sortMessages([...previous, optimistic]));
    wakeRef.current(false);

    try {
      const response = await api.sendMessage(text);
      setMessages((previous) => {
        const withoutTemp = previous.filter((message) => message.id !== tempId);
        const map = new Map(withoutTemp.map((message) => [message.id, message]));
        map.set(response.message.id, response.message);
        return sortMessages([...map.values()]);
      });
      // 不要把游標直接跳到自己這則：期間別人送出的訊息 id 比較小，會被輪詢略過。
      // 下次輪詢會把自己這則再拿一次，merge 會去重。
    } catch (caught) {
      setMessages((previous) => previous.filter((message) => message.id !== tempId));
      throw caught;
    }
  }, []);

  const remove = useCallback(async (id: string) => {
    await api.deleteMessage(id);
    setMessages((previous) =>
      previous.map((message) =>
        message.id === id
          ? { ...message, deleted: true, kind: 'deleted' as const, body: null }
          : message,
      ),
    );
    setPinned((current) => (current?.message.id === id ? null : current));
  }, []);

  const pin = useCallback(async (id: string) => {
    const response = await api.pinMessage(id);
    setPinned(response.pinned);
  }, []);

  const unpin = useCallback(async () => {
    await api.unpinMessage();
    setPinned(null);
  }, []);

  return {
    messages,
    pinned,
    todos,
    pin,
    unpin,
    loading,
    error,
    hasMore,
    loadOlder,
    send,
    remove,
    refresh: async () => {
      await poll();
      wake(false);
    },
    wake,
    paused,
  };
}