/**
 * 羣組待辦：所有成員都能新增、編輯、勾選完成；刪除限建立者或管理員。
 *
 * 到期與逾期由前端依 dueDate（YYYY-MM-DD）與當地日期判斷，伺服器不需要排程。
 */
import { Hono } from 'hono';
import { recordAudit } from '../audit';
import { requireAuth } from '../auth';
import type { AppBindings } from '../context';
import { HttpError, optionalString, readJson, requireString } from '../http';
import { ISO_TIME } from '../schema';
import type { Sql } from '../types';

export const todoRoutes = new Hono<AppBindings>();

todoRoutes.use('*', requireAuth);

export const TODO_TITLE_MAX = 200;
export const TODO_NOTE_MAX = 2000;
const DONE_LIMIT = 100;

interface TodoRow {
  id: string;
  title: string;
  note: string | null;
  dueDate: string | null;
  messageId: string | null;
  createdAt: string;
  doneAt: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  assigneeColor: string | null;
  creatorId: string | null;
  creatorName: string | null;
  doneByName: string | null;
}

const SELECT_TODOS = `
  select t.id::text as id,
         t.title,
         t.note,
         to_char(t.due_date, 'YYYY-MM-DD') as "dueDate",
         t.message_id::text as "messageId",
         ${ISO_TIME('t.created_at')} as "createdAt",
         ${ISO_TIME('t.done_at')} as "doneAt",
         a.id as "assigneeId",
         a.display_name as "assigneeName",
         a.color as "assigneeColor",
         cu.id as "creatorId",
         cu.display_name as "creatorName",
         du.display_name as "doneByName"
  from todos t
  left join users a on a.id = t.assignee_id
  left join users cu on cu.id = t.created_by
  left join users du on du.id = t.done_by
`;

function toTodo(row: TodoRow) {
  return {
    id: row.id,
    title: row.title,
    note: row.note,
    dueDate: row.dueDate,
    messageId: row.messageId,
    createdAt: row.createdAt,
    done: row.doneAt !== null,
    doneAt: row.doneAt,
    doneBy: row.doneByName,
    assignee: row.assigneeId
      ? { id: row.assigneeId, name: row.assigneeName ?? '未知成員', color: row.assigneeColor ?? '#6d5df6' }
      : null,
    creator: row.creatorId ? { id: row.creatorId, name: row.creatorName ?? '未知成員' } : null,
  };
}

async function fetchTodo(db: Sql, id: string) {
  const rows = await db.query<TodoRow>(`${SELECT_TODOS} where t.id = $1::bigint`, [id]);
  return rows.length ? toTodo(rows[0]) : null;
}

export async function countOpenTodos(db: Sql): Promise<number> {
  const rows = await db.query<{ count: string | number }>(
    'select count(*)::int as count from todos where done_at is null',
  );
  return Number(rows[0]?.count ?? 0);
}

/** 聊天頂端用：未完成數與最近要到期的一項（沒有到期日的排最後）。 */
export async function fetchTodoBrief(db: Sql) {
  const rows = await db.query<TodoRow>(
    `${SELECT_TODOS} where t.done_at is null order by t.due_date asc nulls last, t.id asc limit 1`,
  );
  return { openCount: await countOpenTodos(db), next: rows.length ? toTodo(rows[0]) : null };
}

function parseId(raw: string): string {
  if (!/^\d{1,18}$/.test(raw)) throw new HttpError(400, 'invalid_id', '待辦編號格式錯誤。');
  return raw;
}

/** YYYY-MM-DD 且是真實存在的日期；null／空字串代表沒有到期日。 */
export function parseDueDate(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new HttpError(400, 'invalid_field', '到期日格式應為 YYYY-MM-DD。');
  }
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d || y < 2000 || y > 2100) {
    throw new HttpError(400, 'invalid_field', '到期日不是有效的日期。');
  }
  return value;
}

async function parseAssignee(db: Sql, value: unknown): Promise<string | null> {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^[0-9a-f-]{36}$/i.test(value)) {
    throw new HttpError(400, 'invalid_field', '指派成員編號格式錯誤。');
  }
  const rows = await db.query<{ id: string }>(
    `select id from users where id = $1::uuid and status = 'active'`,
    [value],
  );
  if (!rows.length) throw new HttpError(400, 'invalid_assignee', '找不到這位成員，或帳號已停用。');
  return value;
}

/** 側邊欄徽章用：未完成總數與指派給自己的未完成數。 */
todoRoutes.get('/summary', async (c) => {
  const db = c.get('db');
  const rows = await db.query<{ mine: string | number }>(
    'select count(*)::int as mine from todos where done_at is null and assignee_id = $1',
    [c.get('user').id],
  );
  return c.json({ openCount: await countOpenTodos(db), mineOpen: Number(rows[0]?.mine ?? 0) });
});

/** 列表：status=open（預設，未完成，依到期日排序）、done（最近完成的 100 筆）。 */
todoRoutes.get('/', async (c) => {
  const db = c.get('db');
  const status = c.req.query('status') === 'done' ? 'done' : 'open';
  const rows =
    status === 'open'
      ? await db.query<TodoRow>(
          `${SELECT_TODOS} where t.done_at is null
           order by t.due_date asc nulls last, t.id asc`,
        )
      : await db.query<TodoRow>(
          `${SELECT_TODOS} where t.done_at is not null
           order by t.done_at desc, t.id desc limit ${DONE_LIMIT}`,
        );
  return c.json({ todos: rows.map(toTodo), openCount: await countOpenTodos(db) });
});

todoRoutes.post('/', async (c) => {
  const body = await readJson(c);
  const db = c.get('db');
  const user = c.get('user');

  const title = requireString(body.title, 'title', { min: 1, max: TODO_TITLE_MAX });
  const note = optionalString(body.note, TODO_NOTE_MAX);
  const dueDate = parseDueDate(body.dueDate);
  const assigneeId = await parseAssignee(db, body.assigneeId);

  let messageId: string | null = null;
  if (body.messageId !== undefined && body.messageId !== null && body.messageId !== '') {
    if (typeof body.messageId !== 'string' || !/^\d{1,18}$/.test(body.messageId)) {
      throw new HttpError(400, 'invalid_field', '訊息編號格式錯誤。');
    }
    const rows = await db.query<{ id: string }>(
      'select id::text as id from messages where id = $1::bigint and deleted_at is null',
      [body.messageId],
    );
    if (!rows.length) throw new HttpError(404, 'not_found', '找不到這則訊息。');
    messageId = body.messageId;
  }

  const inserted = await db.query<{ id: string }>(
    `insert into todos (title, note, due_date, assignee_id, message_id, created_by)
     values ($1, $2, $3::date, $4, $5::bigint, $6) returning id::text as id`,
    [title, note, dueDate, assigneeId, messageId, user.id],
  );
  const id = inserted[0].id;
  // 稽核不記內容，只記編號。
  await recordAudit(db, { id: user.id, name: user.displayName }, 'todo.create', { type: 'todo', id });
  return c.json({ todo: await fetchTodo(db, id), openCount: await countOpenTodos(db) }, 201);
});

/** 部分更新：只改有帶的欄位；done=true／false 勾選或取消完成。 */
todoRoutes.patch('/:id', async (c) => {
  const id = parseId(c.req.param('id'));
  const body = await readJson(c);
  const db = c.get('db');
  const user = c.get('user');

  const existing = await fetchTodo(db, id);
  if (!existing) throw new HttpError(404, 'not_found', '找不到這個待辦。');

  const sets: string[] = [];
  const params: unknown[] = [];
  const set = (fragment: (n: number) => string, value: unknown) => {
    params.push(value);
    sets.push(fragment(params.length));
  };

  if ('title' in body) set((n) => `title = $${n}`, requireString(body.title, 'title', { min: 1, max: TODO_TITLE_MAX }));
  if ('note' in body) set((n) => `note = $${n}`, optionalString(body.note, TODO_NOTE_MAX));
  if ('dueDate' in body) set((n) => `due_date = $${n}::date`, parseDueDate(body.dueDate));
  if ('assigneeId' in body) set((n) => `assignee_id = $${n}`, await parseAssignee(db, body.assigneeId));
  if ('done' in body) {
    if (typeof body.done !== 'boolean') throw new HttpError(400, 'invalid_field', '欄位 done 必須是布林值。');
    if (body.done && !existing.done) {
      sets.push('done_at = now()');
      set((n) => `done_by = $${n}`, user.id);
    } else if (!body.done && existing.done) {
      sets.push('done_at = null', 'done_by = null');
    }
  }

  if (sets.length) {
    sets.push('updated_at = now()');
    params.push(id);
    await db.query(`update todos set ${sets.join(', ')} where id = $${params.length}::bigint`, params);
  }
  return c.json({ todo: await fetchTodo(db, id), openCount: await countOpenTodos(db) });
});

todoRoutes.delete('/:id', async (c) => {
  const id = parseId(c.req.param('id'));
  const db = c.get('db');
  const user = c.get('user');

  const existing = await fetchTodo(db, id);
  if (!existing) throw new HttpError(404, 'not_found', '找不到這個待辦。');
  if (user.role !== 'admin' && existing.creator?.id !== user.id) {
    throw new HttpError(403, 'forbidden', '只有建立者或管理員可以刪除這個待辦。');
  }
  await db.query('delete from todos where id = $1::bigint', [id]);
  await recordAudit(db, { id: user.id, name: user.displayName }, 'todo.delete', { type: 'todo', id });
  return c.json({ ok: true, id, openCount: await countOpenTodos(db) });
});
