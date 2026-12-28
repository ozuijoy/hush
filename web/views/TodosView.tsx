import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { formatRelative } from '../lib/format';
import { dueState, formatDue, localDateKey } from '../lib/todos';
import type { Todo, User } from '../lib/types';
import { CheckIcon, ChatIcon, PlusIcon, TrashIcon } from '../components/Icons';
import { Button, EmptyState, Modal, Spinner, cx } from '../components/ui';
import { TodoDialog } from '../components/TodoDialog';
import { useToast } from '../components/Toast';

const POLL_INTERVAL = 30_000;

type Filter = 'open' | 'mine' | 'done';

const dueTone = {
  overdue: 'text-rose-300',
  today: 'text-amber-300',
  soon: 'text-amber-200/80',
  later: 'text-white/40',
} as const;

export function TodosView({
  user,
  members,
  onCountChange,
  onOpenMessage,
}: {
  user: User;
  members: User[];
  onCountChange: (openCount: number) => void;
  onOpenMessage: (messageId: string) => void;
}) {
  const toast = useToast();
  const [filter, setFilter] = useState<Filter>('open');
  const [todos, setTodos] = useState<Todo[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Todo | null>(null);
  const [removing, setRemoving] = useState<Todo | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const today = localDateKey();

  const load = useCallback(async () => {
    try {
      const response = await api.todos(filter === 'done' ? 'done' : 'open');
      setTodos(response.todos);
      onCountChange(response.openCount);
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : '無法載入待辦。', 'error');
    } finally {
      setLoading(false);
    }
  }, [filter, onCountChange, toast]);

  useEffect(() => {
    setLoading(true);
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, POLL_INTERVAL);
    return () => window.clearInterval(timer);
  }, [load]);

  const visible = filter === 'mine' ? todos.filter((todo) => todo.assignee?.id === user.id) : todos;

  const toggle = async (todo: Todo) => {
    setBusyId(todo.id);
    try {
      const response = await api.updateTodo(todo.id, { done: !todo.done });
      onCountChange(response.openCount);
      // 勾選後移到另一個分頁，從目前清單拿掉。
      setTodos((list) => list.filter((item) => item.id !== todo.id));
      toast(response.todo.done ? '已完成。' : '已移回未完成。', 'success');
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : '更新失敗。', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const confirmRemove = async () => {
    if (!removing) return;
    setBusyId(removing.id);
    try {
      const response = await api.deleteTodo(removing.id);
      onCountChange(response.openCount);
      setTodos((list) => list.filter((item) => item.id !== removing.id));
      toast('待辦已刪除。', 'success');
      setRemoving(null);
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : '刪除失敗。', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const tabs: Array<{ id: Filter; label: string }> = [
    { id: 'open', label: '未完成' },
    { id: 'mine', label: '指派給我' },
    { id: 'done', label: '已完成' },
  ];

  return (
    <section className="flex h-full min-h-0 flex-col">
      <header className="border-b border-white/[0.06] px-4 py-5 lg:px-8">
        <div className="mx-auto flex max-w-3xl items-end justify-between gap-4">
          <div>
            <p className="text-[10.5px] font-medium uppercase tracking-[0.16em] text-white/25">待辦</p>
            <h1 className="mt-1 text-[22px] font-semibold tracking-[-0.02em] text-white">羣組待辦</h1>
            <p className="mt-1 text-[12.5px] text-white/40">大家一起看、一起勾。也可以在聊天訊息上直接轉成待辦。</p>
          </div>
          <Button
            onClick={() => {
              setEditing(null);
              setDialogOpen(true);
            }}
          >
            <PlusIcon size={16} /> 新增
          </Button>
        </div>
        <div className="mx-auto mt-4 flex max-w-3xl gap-1.5">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={cx(
                'rounded-full px-3 py-1 text-[12.5px] transition',
                filter === tab.id
                  ? 'bg-[#7c6cff]/20 text-[#c9c0ff]'
                  : 'text-white/45 hover:bg-white/[0.05] hover:text-white/75',
              )}
              aria-pressed={filter === tab.id}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 lg:px-8">
        <div className="mx-auto max-w-3xl">
          {loading && !todos.length ? (
            <div className="flex justify-center py-16">
              <Spinner size={18} />
            </div>
          ) : visible.length === 0 ? (
            <div className="panel">
              <EmptyState
                icon={<CheckIcon size={20} />}
                title={filter === 'done' ? '還沒有完成的待辦' : filter === 'mine' ? '沒有指派給你的待辦' : '目前沒有待辦'}
                description={filter === 'open' ? '按「新增」，或在聊天訊息上按勾勾圖示轉成待辦。' : undefined}
              />
            </div>
          ) : (
            <ul className="space-y-2">
              {visible.map((todo) => {
                const state = todo.done ? null : dueState(todo.dueDate, today);
                const canDelete = user.role === 'admin' || todo.creator?.id === user.id;
                return (
                  <li
                    key={todo.id}
                    className={cx(
                      'panel group flex items-start gap-3 p-3.5',
                      state === 'overdue' && 'border-rose-400/25',
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => void toggle(todo)}
                      disabled={busyId === todo.id}
                      className={cx(
                        'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition',
                        todo.done
                          ? 'border-emerald-400/50 bg-emerald-400/20 text-emerald-300'
                          : 'border-white/25 text-transparent hover:border-[#a99bff] hover:text-[#a99bff]/60',
                      )}
                      aria-label={todo.done ? '移回未完成' : '標記完成'}
                      title={todo.done ? '移回未完成' : '標記完成'}
                    >
                      {busyId === todo.id ? <Spinner size={11} /> : <CheckIcon size={13} />}
                    </button>

                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left"
                      onClick={() => {
                        setEditing(todo);
                        setDialogOpen(true);
                      }}
                      title="編輯"
                    >
                      <p
                        className={cx(
                          'whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-[14px] leading-snug',
                          todo.done ? 'text-white/40 line-through' : 'text-white/90',
                        )}
                      >
                        {todo.title}
                      </p>
                      {todo.note ? (
                        <p className="mt-1 line-clamp-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-[12.5px] text-white/40">
                          {todo.note}
                        </p>
                      ) : null}
                      <p className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-white/35">
                        {todo.assignee ? (
                          <span className="inline-flex items-center gap-1.5">
                            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: todo.assignee.color }} aria-hidden="true" />
                            {todo.assignee.id === user.id ? '指派給你' : `指派給 ${todo.assignee.name}`}
                          </span>
                        ) : null}
                        {todo.dueDate && !todo.done ? (
                          <span className={state ? dueTone[state] : undefined}>{formatDue(todo.dueDate, today)}</span>
                        ) : null}
                        {todo.done && todo.doneAt ? (
                          <span>
                            {todo.doneBy ?? '有人'} 完成 · {formatRelative(todo.doneAt)}
                          </span>
                        ) : (
                          <span>
                            {todo.creator?.name ?? '已移除的成員'} 建立 · {formatRelative(todo.createdAt)}
                          </span>
                        )}
                      </p>
                    </button>

                    <div className="flex shrink-0 items-center gap-1">
                      {todo.messageId ? (
                        <button
                          type="button"
                          onClick={() => onOpenMessage(todo.messageId as string)}
                          className="rounded-md p-1 text-white/30 transition hover:text-[#a99bff]"
                          aria-label="查看原訊息"
                          title="查看原訊息"
                        >
                          <ChatIcon size={15} />
                        </button>
                      ) : null}
                      {canDelete ? (
                        <button
                          type="button"
                          onClick={() => setRemoving(todo)}
                          className="rounded-md p-1 text-white/30 opacity-100 transition hover:text-rose-300 lg:opacity-0 lg:group-hover:opacity-100 focus-visible:opacity-100"
                          aria-label="刪除待辦"
                          title="刪除待辦"
                        >
                          <TrashIcon size={15} />
                        </button>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      <TodoDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        members={members}
        editing={editing}
        onSaved={(_todo, openCount) => {
          onCountChange(openCount);
          void load();
        }}
      />

      <Modal
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title="刪除這個待辦？"
        description={removing ? `「${removing.title}」會從清單移除，無法復原。` : undefined}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRemoving(null)}>
              取消
            </Button>
            <Button variant="danger" loading={busyId === removing?.id} onClick={() => void confirmRemove()}>
              刪除
            </Button>
          </>
        }
      />
    </section>
  );
}
