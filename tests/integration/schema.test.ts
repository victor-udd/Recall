import { afterAll, describe, expect, it } from 'vitest';

import { createTestPrismaClient } from '../helpers/testDatabase.js';

const prisma = createTestPrismaClient();

afterAll(async () => {
  await prisma.$disconnect();
});

describe('pgvector schema', () => {
  it('enables the vector extension', async () => {
    const rows = await prisma.$queryRaw<Array<{ extname: string }>>`
      SELECT extname FROM pg_extension WHERE extname = 'vector'
    `;

    expect(rows).toEqual([{ extname: 'vector' }]);
  });

  it('uses vector(768) for the embedding column', async () => {
    const rows = await prisma.$queryRaw<Array<{ data_type: string }>>`
      SELECT format_type(a.atttypid, a.atttypmod) AS data_type
      FROM pg_attribute a
      JOIN pg_class t ON t.oid = a.attrelid
      WHERE t.relname = 'Embedding' AND a.attname = 'vector' AND a.attnum > 0
    `;

    expect(rows[0]?.data_type).toBe('vector(768)');
  });

  it('creates an HNSW cosine index', async () => {
    const rows = await prisma.$queryRaw<Array<{ indexname: string; indexdef: string }>>`
      SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'Embedding'
    `;
    const index = rows.find((row) => row.indexname === 'Embedding_vector_hnsw_idx');

    expect(index?.indexdef).toContain('USING hnsw');
    expect(index?.indexdef).toContain('vector_cosine_ops');
  });

  it('cascades chunk deletes from documents', async () => {
    const rows = await prisma.$queryRaw<Array<{ delete_rule: string }>>`
      SELECT rc.delete_rule
      FROM information_schema.referential_constraints rc
      WHERE rc.constraint_name = 'Chunk_documentId_fkey'
    `;

    expect(rows[0]?.delete_rule).toBe('CASCADE');
  });
});
