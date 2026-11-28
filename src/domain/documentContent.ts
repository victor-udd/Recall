import { createHash } from 'node:crypto';

export const ALLOWED_DOCUMENT_TYPES = {
  'text/plain': ['txt'],
  'text/markdown': ['md', 'markdown'],
} as const;

export type AllowedDocumentMimeType = keyof typeof ALLOWED_DOCUMENT_TYPES;

export interface NormalizedDocumentContent {
  text: string;
  bytes: number;
  checksum: string;
}

export class DocumentContentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DocumentContentError';
  }
}

function normalizeMimeType(value: string): string {
  return value.split(';', 1)[0]?.trim().toLowerCase() ?? '';
}

function extensionOf(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot === -1 ? '' : base.slice(dot + 1).toLowerCase();
}

export function validateDocumentType(filename: string, mimeType: string): AllowedDocumentMimeType {
  const normalizedMimeType = normalizeMimeType(mimeType);

  if (!Object.hasOwn(ALLOWED_DOCUMENT_TYPES, normalizedMimeType)) {
    throw new DocumentContentError(`Unsupported MIME type: ${normalizedMimeType || 'none'}`);
  }

  const allowed: readonly string[] = ALLOWED_DOCUMENT_TYPES[normalizedMimeType as AllowedDocumentMimeType];
  const extension = extensionOf(filename);

  if (!allowed.includes(extension)) {
    throw new DocumentContentError(
      `Filename extension .${extension || 'none'} does not match ${normalizedMimeType}`,
    );
  }

  return normalizedMimeType as AllowedDocumentMimeType;
}

export function normalizeDocumentText(text: string): string {
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

export function assertUsableDocumentText(text: string): void {
  if (text.length === 0 || text.trim().length === 0) {
    throw new DocumentContentError('Document is empty');
  }

  for (const character of text) {
    const codePoint = character.codePointAt(0) ?? 0;
    const isAllowedControl = character === '\n' || character === '\t';
    const isForbiddenControl =
      (codePoint < 0x20 && !isAllowedControl) ||
      (codePoint >= 0x7f && codePoint <= 0x9f) ||
      codePoint === 0xfffd;

    if (isForbiddenControl) {
      throw new DocumentContentError('Document contains binary or invalid text content');
    }
  }
}

export function normalizeDocument(buffer: Buffer, maxBytes?: number): NormalizedDocumentContent {
  if (buffer.length === 0) {
    throw new DocumentContentError('Document is empty');
  }

  if (maxBytes !== undefined && buffer.length > maxBytes) {
    throw new DocumentContentError(`Document exceeds the ${maxBytes}-byte upload limit`);
  }

  let decoded: string;
  try {
    decoded = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer);
  } catch {
    throw new DocumentContentError('Document is not valid UTF-8');
  }

  const text = normalizeDocumentText(decoded);
  assertUsableDocumentText(text);

  return {
    text,
    bytes: Buffer.byteLength(text, 'utf8'),
    checksum: createHash('sha256').update(text, 'utf8').digest('hex'),
  };
}
