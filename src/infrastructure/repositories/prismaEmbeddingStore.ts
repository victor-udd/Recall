import { randomUUID } from 'node:crypto';

import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import type {
  EmbeddingSearchInput,
  EmbeddingSearchMatch,
  EmbeddingSpaceSummary,
  EmbeddingStore,
  NewChunkEmbedding,
} from '../../application/ports/index.js';

interface RawSearchRow {
  chunkId: string;
  documentId: string;
  ordinal: number;
  content: string;
  metadata: Record<string, unknown>;
  filename: string;
  similarity: number;
}

export function toVectorLiteral(vector: readonly number[], dimensions: number): string {
  if (!Number.isInteger(dimensions) || dimensions <= 0) {
    throw new Error('Embedding dimensions must be a positive integer');
  }
  if (vector.length !== dimensions) {
    throw new Error(`Expected ${dimensions}-dimensional vector, received ${vector.length}`);
  }
  if (vector.some((value) => typeof value !== 'number' || !Number.isFinite(value))) {
    throw new Error('Embedding vector contains non-finite values');
  }
  return `[${vector.join(',')}]`;
}

export class PrismaEmbeddingStore implements EmbeddingStore {
  constructor(private readonly prisma: PrismaClient) {}

  async replaceDocumentEmbeddings(
    documentId: string,
    model: string,
    dimensions: number,
    chunks: NewChunkEmbedding[],
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const document = await tx.document.findUnique({ where: { id: documentId }, select: { id: true } });
      if (!document) {
        throw new Error(`Document ${documentId} does not exist`);
      }

      await tx.chunk.deleteMany({ where: { documentId } });

      for (const chunk of chunks) {
        const vector = toVectorLiteral(chunk.vector, dimensions);
        const created = await tx.chunk.create({
          data: {
            documentId,
            ordinal: chunk.ordinal,
            content: chunk.content,
            metadata: chunk.metadata as Prisma.InputJsonValue,
          },
        });

        await tx.$executeRaw`
          INSERT INTO "Embedding" ("id", "chunkId", "model", "dimensions", "vector", "createdAt")
          VALUES (${randomUUID()}::uuid, ${created.id}::uuid, ${model}, ${dimensions}, ${vector}::vector, NOW())
        `;
      }

      await tx.document.update({ where: { id: documentId }, data: { chunkCount: chunks.length } });
    });
  }

  async search(input: EmbeddingSearchInput): Promise<EmbeddingSearchMatch[]> {
    const vector = toVectorLiteral(input.vector, input.dimensions);
    const conditions: Prisma.Sql[] = [
      Prisma.sql`d."status"::text = 'READY'`,
      Prisma.sql`e."model" = ${input.model}`,
      Prisma.sql`e."dimensions" = ${input.dimensions}`,
    ];

    if (input.documentIds && input.documentIds.length > 0) {
      const ids = input.documentIds.map((id) => Prisma.sql`${id}::uuid`);
      conditions.push(Prisma.sql`c."documentId" IN (${Prisma.join(ids)})`);
    }

    const rows = await this.prisma.$queryRaw<RawSearchRow[]>(Prisma.sql`
      SELECT
        c."id" AS "chunkId",
        c."documentId" AS "documentId",
        c."ordinal" AS "ordinal",
        c."content" AS "content",
        c."metadata" AS "metadata",
        d."filename" AS "filename",
        1 - (e."vector" <=> ${vector}::vector) AS "similarity"
      FROM "Embedding" e
      JOIN "Chunk" c ON c."id" = e."chunkId"
      JOIN "Document" d ON d."id" = c."documentId"
      WHERE ${Prisma.join(conditions, ' AND ')}
        AND 1 - (e."vector" <=> ${vector}::vector) >= ${input.minSimilarity}
      ORDER BY e."vector" <=> ${vector}::vector
      LIMIT ${input.topK}
    `);

    return rows.map((row) => ({
      chunkId: row.chunkId,
      documentId: row.documentId,
      ordinal: row.ordinal,
      content: row.content,
      metadata: row.metadata,
      filename: row.filename,
      similarity: row.similarity,
    }));
  }

  async getEmbeddingSpaces(): Promise<EmbeddingSpaceSummary[]> {
    const rows = await this.prisma.$queryRaw<
      Array<{ model: string; dimensions: number; chunkCount: bigint }>
    >`
      SELECT
        e."model" AS "model",
        e."dimensions" AS "dimensions",
        COUNT(*)::bigint AS "chunkCount"
      FROM "Embedding" e
      JOIN "Chunk" c ON c."id" = e."chunkId"
      JOIN "Document" d ON d."id" = c."documentId"
      WHERE d."status"::text = 'READY'
      GROUP BY e."model", e."dimensions"
      ORDER BY e."model", e."dimensions"
    `;

    return rows.map((row) => ({
      model: row.model,
      dimensions: row.dimensions,
      chunkCount: Number(row.chunkCount),
    }));
  }
}
