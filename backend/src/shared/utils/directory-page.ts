import type { QueryResultRow } from 'pg';
import { z } from 'zod';
import { inReadSnapshot, pool, type DbClient } from '../../config/db.ts';

export const directoryQuery = z.object({
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  q: z.string().trim().max(150).default(''),
});

const pageSize = 25;

// Callers supply a fixed SELECT with id and createdAt. All user input is bound as parameters.
export function readDirectoryPage<T extends QueryResultRow>(select: string, values: unknown[], page: number, db: DbClient = pool) {
  return inReadSnapshot(async client => {
    const count = await client.query<{ total: number }>(`SELECT count(*)::int AS total FROM (${select}) AS records`, values);
    const total = count.rows[0]!.total;
    const rows = await client.query<T>(`${select} ORDER BY "createdAt" DESC, id LIMIT ${pageSize} OFFSET $${values.length + 1}`,
      [...values, (page - 1) * pageSize]);
    return { items: rows.rows, total, pageSize, hasMore: page * pageSize < total };
  }, db);
}
