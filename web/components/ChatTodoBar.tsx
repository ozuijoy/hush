import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { dueState, formatDue, localDateKey } from '../lib/todos';
import type { Todo, TodoBrief, User } from '../lib/types';
import { CheckIcon, ChevronRightIcon } from './Icons';
import { Spinner, cx } from './ui';
import { useToast } from './Toast';

const dueTone = {
  overdue: 'text-rose-300',
  today: 'text-amber-300',
  soon: 'text-amber-200/80',
  later: 'text-white/40',
} as const;

/** 聊天頂端的待辦列：顯示未完成數與最近到期的一項，點開可直接勾選完成。 */
export function ChatTodoBar({
  brief,
  user,
  onChanged,
  onOpenAll,
}: {
  brief: TodoBrief | null;
  user: User;
  onChanged: () => void;
  onOpenAll?: () => void;
}) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Todo[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const today = localDateKey();

  const load = async () => {
    try {
      setItems((await api.todos('open')).todos);
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : '無法載入待辦。', 'error');
    }
  };

  // 展開時跟著輪詢結果更新清單（別人新增或勾掉時）。
  useEffect(() => {
    if (open) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, brief?.openCount, brief?.next?.id]);

  if (!brief || brief.openCount === 0) return null;
  const next = brief.next;
  const nextState = next ? dueState(next.dueDate, today) : null;

  const complete = async (todo: Todo) => {
    setBusyId(todo.id);
    try {
      await api.updateTodo(todo.id, { done: true });
      setItems((list) => list?.filter((item) => item.id !== todo.id) ?? null);
      toast('已完成。', 'success');
      onChanged();
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : '更新失敗。', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="border-b border-white/[0.06] bg-white/[0.015]">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-2.5 px-4 py-2 text-left lg:px-8"
        aria-expanded={open}
      >
        <CheckIcon size={15} className="shrink-0 text-emerald-300/80" />
        <span className="shrink-0 text-[12px] text-white/55">待辦 {brief.openCount} 項</span>
        {next ? (
          <span className="flex min-w-0 flex-1 items-center gap-1.5 text-[12.5px]">
            <span className="text-white/20">·</span>
            <span className="truncate text-white/80">{next.title}</span>
            {next.dueDate ? (
              <span className={cx('shrink-0 text-[11.5px]', nextState ? dueTone[nextState] : undefined)}>
                {formatDue(next.dueDate, today)}
              </span>
            ) : null}
          </span>
        ) : (
          <span className="flex-1" />
        )}
        <ChevronRightIcon
          size={14}
          className={cx('shrink-0 text-white/35 transition-transform', open && 'rotate-90')}
        />
      </button>

      {open ? (
        <div className="px-4 pb-3 lg:px-8">
          {items === null ? (
            <div className="flex justify-center py-3">
              <Spinner size={14} />
            </div>
          ) : (
            <ul className="max-h-60 space-y-1 overflow-y-auto">
              {items.map((todo) => {
                const state = dueState(todo.dueDate, today);
                return (
                  <li key={todo.id} className="flex items-start gap-2.5 rounded-lg px-1.5 py-1.5 hover:bg-white/[0.03]">
                    <button
                      type="button"
                      onClick={() => void complete(todo)}
                      disabled={busyId === todo.id}
                      className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border border-white/25 text-transparent transition hover:border-[#a99bff] hover:text-[#a99bff]/60"
                      aria-label="標記完成"
                      title="標記完成"
                    >
                      {busyId === todo.id ? <Spinner size={10} /> : <CheckIcon size={11} />}
                    </button>
                    <span className="min-w-0 flex-1">
                      <span className="block break-words [overflow-wrap:anywhere] text-[13px] leading-snug text-white/85">
                        {todo.title}
                      </span>
                      <span className="mt-0.5 flex flex-wrap gap-x-2 text-[11px] text-white/35">
                        {todo.assignee ? (
                          <span>{todo.assignee.id === user.id ? '指派給你' : `指派給 ${todo.assignee.name}`}</span>
                        ) : null}
                        {todo.dueDate ? (
                          <span className={state ? dueTone[state] : undefined}>{formatDue(todo.dueDate, today)}</span>
                        ) : null}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          {onOpenAll ? (
            <button
              type="button"
              onClick={onOpenAll}
              className="mt-1.5 px-1.5 text-[11.5px] text-[#a99bff]/80 hover:text-[#c9c0ff]"
            >
              開啟待辦頁（新增、編輯、已完成）
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
