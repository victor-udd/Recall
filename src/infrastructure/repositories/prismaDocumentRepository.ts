import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import type { DocumentRecord } from '../../domain/document.js';
import type {
  CreateDocumentInput,
  DocumentRepository,
  ListDocumentsInput,
  UpdateDocumentInput,
} from '../../application/ports/index.js';

type PrismaDocument = Prisma.DocumentGetPayload<{}>;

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
    const row = await this.prisma.document.create({ data: input });
    return toDocumentRecord(row);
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
    const row = await this.prisma.document.update({ where: { id }, data: input });
    return toDocumentRecord(row);
  }

  async delete(id: string): Promise<boolean> {
    const result = await this.prisma.document.deleteMany({ where: { id } });
    return result.count > 0;
  }
}
