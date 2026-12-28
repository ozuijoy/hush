import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { Todo, User } from '../lib/types';
import { localDateKey } from '../lib/todos';
import { Button, Field, Modal } from './ui';
import { useToast } from './Toast';

/** 新增或編輯待辦。從訊息轉成待辦時帶入 messageId 與預設標題。 */
export function TodoDialog({
  open,
  onClose,
  members,
  editing,
  initialTitle,
  messageId,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  members: User[];
  editing?: Todo | null;
  initialTitle?: string;
  messageId?: string | null;
  onSaved: (todo: Todo, openCount: number) => void;
}) {
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTitle(editing?.title ?? (initialTitle ?? '').slice(0, 200));
    setNote(editing?.note ?? '');
    setAssigneeId(editing?.assignee?.id ?? '');
    setDueDate(editing?.dueDate ?? '');
  }, [open, editing, initialTitle]);

  const activeMembers = members.filter((member) => member.status === 'active');
  const canSubmit = title.trim().length > 0 && title.trim().length <= 200;

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    try {
      const payload = {
        title: title.trim(),
        note: note.trim() || null,
        assigneeId: assigneeId || null,
        dueDate: dueDate || null,
      };
      const response = editing
        ? await api.updateTodo(editing.id, payload)
        : await api.createTodo({ ...payload, messageId: messageId ?? null });
      toast(editing ? '待辦已更新。' : '已加入待辦。', 'success');
      onSaved(response.todo, response.openCount);
      onClose();
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : '儲存失敗。', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? '編輯待辦' : messageId ? '把訊息轉成待辦' : '新增待辦'}
      description="所有成員都看得到，也都能勾選完成。"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button loading={busy} disabled={!canSubmit} onClick={() => void submit()}>
            {editing ? '儲存' : '加入待辦'}
          </Button>
        </>
      }
    >
      <Field
        label="要做什麼"
        hint={`${title.trim().length}/200`}
        value={title}
        maxLength={200}
        autoFocus
        onChange={(event) => setTitle(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) void submit();
        }}
      />
      <label className="block">
        <span className="mb-1.5 block text-[12px] font-medium text-white/55">備註（可不填）</span>
        <textarea
          className="field min-h-[72px] resize-y py-2.5"
          value={note}
          maxLength={2000}
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1.5 block text-[12px] font-medium text-white/55">指派給（可不填）</span>
          <select
            className="field h-11"
            value={assigneeId}
            onChange={(event) => setAssigneeId(event.target.value)}
          >
            <option value="">不指派</option>
            {activeMembers.map((member) => (
              <option key={member.id} value={member.id}>
                {member.displayName}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1.5 flex items-baseline justify-between text-[12px] font-medium text-white/55">
            到期日（可不填）
            {dueDate ? (
              <button
                type="button"
                className="text-[11px] font-normal text-white/35 hover:text-white/70"
                onClick={() => setDueDate('')}
              >
                清除
              </button>
            ) : null}
          </span>
          <input
            type="date"
            className="field h-11 [color-scheme:dark]"
            value={dueDate}
            min={editing ? undefined : localDateKey()}
            onChange={(event) => setDueDate(event.target.value)}
          />
        </label>
      </div>
    </Modal>
  );
}
