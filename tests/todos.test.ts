import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app';
import { loadConfig } from '../src/server/config';
import { ensureSchema } from '../src/server/db';
import type { Sql } from '../src/server/types';

/** 羣組待辦 API：新增、指派、到期日、勾選完成、權限與驗證。 */
const config = loadConfig({
  DATABASE_URL: 'pglite://memory',
  ADMIN_USERNAME: 'admin',
  ADMIN_PASSWORD: 'admin-pass-123',
  STORAGE_DRIVER: 'pg',
  AUTO_MIGRATE: '0',
});

let app: ReturnType<typeof createApp>;
let adminCookie = '';
let aliceCookie = '';
let bobCookie = '';
let aliceId = '';
let bobId = '';

function cookieFrom(response: Response): string {
  const session = (response.headers.getSetCookie?.() ?? []).find((v) => v.startsWith('hush_session='));
  return session ? session.split(';')[0] : '';
}

function call(path: string, options: { method?: string; body?: unknown; cookie?: string } = {}) {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  if (options.cookie) headers.cookie = options.cookie;
  return app.request(path, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

async function login(username: string, password: string) {
  const res = await call('/api/auth/login', { method: 'POST', body: { username, password } });
  expect(res.status).toBe(200);
  return cookieFrom(res);
}

async function addMember(username: string, displayName: string) {
  const res = await call('/api/members', {
    method: 'POST',
    cookie: adminCookie,
    body: { username, displayName, password: `${username}-pass-123` },
  });
  expect(res.status).toBe(201);
  return (await res.json()).member.id as string;
}

beforeAll(async () => {
  const pg = new PGlite({ extensions: { pg_trgm } });
  const sql: Sql = {
    async query<T>(text: string, params: unknown[] = []) {
      return (await pg.query(text, params)).rows as T[];
    },
  };
  await ensureSchema(sql);
  app = createApp({ sql, config });
  adminCookie = await login('admin', 'admin-pass-123');
  aliceId = await addMember('alice', '小艾');
  bobId = await addMember('bob', '小波');
  aliceCookie = await login('alice', 'alice-pass-123');
  bobCookie = await login('bob', 'bob-pass-123');
});

describe('羣組待辦', () => {
  it('未登入不能讀取', async () => {
    expect((await call('/api/todos')).status).toBe(401);
  });

  it('成員新增待辦，指派人與到期日可選，依到期日排序', async () => {
    const plain = await call('/api/todos', { method: 'POST', cookie: aliceCookie, body: { title: '  買投影機  ' } });
    expect(plain.status).toBe(201);
    const plainBody = await plain.json();
    expect(plainBody.todo.title).toBe('買投影機');
    expect(plainBody.todo.assignee).toBeNull();
    expect(plainBody.todo.dueDate).toBeNull();
    expect(plainBody.todo.creator.name).toBe('小艾');
    expect(plainBody.openCount).toBe(1);

    const dated = await call('/api/todos', {
      method: 'POST',
      cookie: aliceCookie,
      body: { title: '訂場地', note: '要能投影', assigneeId: bobId, dueDate: '2027-01-05' },
    });
    expect(dated.status).toBe(201);
    const datedBody = await dated.json();
    expect(datedBody.todo.assignee).toMatchObject({ id: bobId, name: '小波' });
    expect(datedBody.todo.dueDate).toBe('2027-01-05');
    expect(datedBody.todo.note).toBe('要能投影');

    const list = await (await call('/api/todos', { cookie: bobCookie })).json();
    expect(list.todos.map((t: { title: string }) => t.title)).toEqual(['訂場地', '買投影機']);
    expect(list.openCount).toBe(2);

    const polled = await (await call('/api/messages', { cookie: bobCookie })).json();
    expect(polled.todos.openCount).toBe(2);
    expect(polled.todos.next.title).toBe('訂場地');

    const summary = await (await call('/api/todos/summary', { cookie: bobCookie })).json();
    expect(summary).toEqual({ openCount: 2, mineOpen: 1 });
  });

  it('驗證：標題必填、日期與成員要有效', async () => {
    const cases = [
      { title: '' },
      { title: 'x'.repeat(201) },
      { title: 'a', dueDate: '2027-02-30' },
      { title: 'a', dueDate: '明天' },
      { title: 'a', assigneeId: 'not-a-uuid' },
      { title: 'a', assigneeId: '00000000-0000-0000-0000-000000000000' },
      { title: 'a', messageId: 'abc' },
    ];
    for (const body of cases) {
      const res = await call('/api/todos', { method: 'POST', cookie: aliceCookie, body });
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    const missingMessage = await call('/api/todos', {
      method: 'POST',
      cookie: aliceCookie,
      body: { title: 'a', messageId: '999999' },
    });
    expect(missingMessage.status).toBe(404);
  });

  it('從訊息轉成待辦會記住來源訊息', async () => {
    const sent = await (
      await call('/api/messages', { method: 'POST', cookie: bobCookie, body: { body: '週五前寄合約' } })
    ).json();
    const res = await call('/api/todos', {
      method: 'POST',
      cookie: bobCookie,
      body: { title: '週五前寄合約', messageId: sent.message.id },
    });
    expect(res.status).toBe(201);
    const { todo } = await res.json();
    expect(todo.messageId).toBe(sent.message.id);
    await call(`/api/todos/${todo.id}`, { method: 'DELETE', cookie: bobCookie });
  });

  it('任何成員都能勾選完成、取消完成與編輯', async () => {
    const list = await (await call('/api/todos', { cookie: aliceCookie })).json();
    const target = list.todos.find((t: { title: string }) => t.title === '訂場地');

    const done = await call(`/api/todos/${target.id}`, { method: 'PATCH', cookie: aliceCookie, body: { done: true } });
    expect(done.status).toBe(200);
    const doneBody = await done.json();
    expect(doneBody.todo.done).toBe(true);
    expect(doneBody.todo.doneBy).toBe('小艾');
    expect(doneBody.openCount).toBe(1);

    const doneList = await (await call('/api/todos?status=done', { cookie: bobCookie })).json();
    expect(doneList.todos.map((t: { id: string }) => t.id)).toEqual([target.id]);

    const undone = await (
      await call(`/api/todos/${target.id}`, { method: 'PATCH', cookie: bobCookie, body: { done: false } })
    ).json();
    expect(undone.todo.done).toBe(false);
    expect(undone.todo.doneBy).toBeNull();

    const edited = await (
      await call(`/api/todos/${target.id}`, {
        method: 'PATCH',
        cookie: bobCookie,
        body: { title: '訂大場地', dueDate: null, assigneeId: aliceId },
      })
    ).json();
    expect(edited.todo).toMatchObject({ title: '訂大場地', dueDate: null, note: '要能投影' });
    expect(edited.todo.assignee.id).toBe(aliceId);

    const cleared = await (
      await call(`/api/todos/${target.id}`, { method: 'PATCH', cookie: bobCookie, body: { assigneeId: null, note: '' } })
    ).json();
    expect(cleared.todo.assignee).toBeNull();
    expect(cleared.todo.note).toBeNull();

    const bad = await call(`/api/todos/${target.id}`, { method: 'PATCH', cookie: bobCookie, body: { done: 'yes' } });
    expect(bad.status).toBe(400);
    expect((await call('/api/todos/999999', { method: 'PATCH', cookie: bobCookie, body: { done: true } })).status).toBe(404);
    expect((await call('/api/todos/abc', { method: 'PATCH', cookie: bobCookie, body: {} })).status).toBe(400);
  });

  it('刪除只限建立者或管理員', async () => {
    const list = await (await call('/api/todos', { cookie: aliceCookie })).json();
    const [first, second] = list.todos;

    expect((await call(`/api/todos/${first.id}`, { method: 'DELETE', cookie: bobCookie })).status).toBe(403);
    const own = await call(`/api/todos/${first.id}`, { method: 'DELETE', cookie: aliceCookie });
    expect(own.status).toBe(200);
    const byAdmin = await call(`/api/todos/${second.id}`, { method: 'DELETE', cookie: adminCookie });
    expect(byAdmin.status).toBe(200);
    expect((await byAdmin.json()).openCount).toBe(0);
    const polled = await (await call('/api/messages', { cookie: aliceCookie })).json();
    expect(polled.todos).toEqual({ openCount: 0, next: null });
    expect((await call(`/api/todos/${second.id}`, { method: 'DELETE', cookie: adminCookie })).status).toBe(404);
  });

  it('被指派的成員刪除後，待辦保留但指派變空', async () => {
    const carolId = await addMember('carol', '小卡');
    const created = await (
      await call('/api/todos', { method: 'POST', cookie: aliceCookie, body: { title: '交報告', assigneeId: carolId } })
    ).json();
    expect((await call(`/api/members/${carolId}`, { method: 'DELETE', cookie: adminCookie })).status).toBe(200);
    const list = await (await call('/api/todos', { cookie: aliceCookie })).json();
    const todo = list.todos.find((t: { id: string }) => t.id === created.todo.id);
    expect(todo.assignee).toBeNull();
  });
});
