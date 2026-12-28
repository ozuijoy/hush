import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { ensureSchema, schemaReady } from '../src/server/db';
import type { Sql } from '../src/server/types';

describe('自動遷移', () => {
  it('部署後並行請求造成的建表競爭錯誤，會自動重跑一次而不是回 500', async () => {
    const pg = new PGlite();
    let thrown = 0;
    const sql: Sql = {
      async query<T>(text: string, params: unknown[] = []) {
        if (thrown === 0 && text.includes('create table if not exists todos')) {
          thrown += 1;
          throw new Error('duplicate key value violates unique constraint "pg_type_typname_nsp_index"');
        }
        return (await pg.query(text, params)).rows as T[];
      },
    };
    await expect(ensureSchema(sql)).resolves.toBeUndefined();
    expect(thrown).toBe(1);
    expect(await schemaReady(sql)).toBe(true);
  });
});
