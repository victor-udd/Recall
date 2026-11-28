import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import type { DocumentRecord } from '../../domain/document.js';
import {
  DocumentStatusConflictError,
  DuplicateDocumentChecksumError,
} from '../../domain/errors.js';
import type {
  CreateDocumentInput,
  DocumentRepository,
  ListDocumentsInput,
  UpdateDocumentInput,
} from '../../application/ports/index.js';

type PrismaDocument = Prisma.DocumentGetPayload<{}>;

function isChecksumConflict(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'P2002';
}

export function toDocumentRecord(row: PrismaDocument): DocumentRecord {
  return {
    id: row.id,
    filename: row.filename,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    checksum: row.checksum,
    status: row.status,
    rawText: row.rawText,
    chunkCount: row.chunkCount,
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    processedAt: row.processedAt,
  };
}

export class PrismaDocumentRepository implements DocumentRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async create(input: CreateDocumentInput): Promise<DocumentRecord> {
    try {
      const row = await this.prisma.document.create({ data: input });
      return toDocumentRecord(row);
    } catch (error) {
      if (isChecksumConflict(error)) {
        throw new DuplicateDocumentChecksumError();
      }
      throw error;
    }
  }

  async findById(id: string): Promise<DocumentRecord | null> {
    const row = await this.prisma.document.findUnique({ where: { id } });
    return row ? toDocumentRecord(row) : null;
  }

  async findByChecksum(checksum: string): Promise<DocumentRecord | null> {
    const row = await this.prisma.document.findUnique({ where: { checksum } });
    return row ? toDocumentRecord(row) : null;
  }

  async list(input: ListDocumentsInput): Promise<DocumentRecord[]> {
    const rows = await this.prisma.document.findMany({
      where: input.status ? { status: input.status } : undefined,
      orderBy: [{ createdAt: 'desc' }],
      take: input.limit ?? 50,
      skip: input.offset ?? 0,
    });
    return rows.map(toDocumentRecord);
  }

  async update(id: string, input: UpdateDocumentInput): Promise<DocumentRecord> {
    const { expectedStatus, ...data } = input;

    if (expectedStatus === undefined) {
      const row = await this.prisma.document.update({ where: { id }, data });
      return toDocumentRecord(row);
    }

    const row = await this.prisma.$transaction(async (tx) => {
      const result = await tx.document.updateMany({
        where: { id, status: expectedStatus },
        data,
      });
      if (result.count === 0) {
        throw new DocumentStatusConflictError();
      }

      return tx.document.findUniqueOrThrow({ where: { id } });
    });

    return toDocumentRecord(row);
  }

  async delete(id: string): Promise<boolean> {
    const result = await this.prisma.document.deleteMany({ where: { id } });
    return result.count > 0;
  }
}
