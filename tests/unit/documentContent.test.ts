import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  DocumentContentError,
  normalizeDocument,
  validateDocumentType,
} from '../../src/domain/documentContent.js';

describe('document upload content', () => {
  it('accepts matching MIME types and extensions', () => {
    expect(validateDocumentType('notes.txt', 'text/plain; charset=utf-8')).toBe('text/plain');
    expect(validateDocumentType('notes.md', 'text/markdown')).toBe('text/markdown');
    expect(validateDocumentType('notes.markdown', 'TEXT/MARKDOWN')).toBe('text/markdown');
  });

  it('rejects unsupported or mismatched types', () => {
    expect(() => validateDocumentType('notes.pdf', 'application/pdf')).toThrow(DocumentContentError);
    expect(() => validateDocumentType('notes.txt', 'text/markdown')).toThrow(/does not match/);
    expect(() => validateDocumentType('notes', 'text/plain')).toThrow(/extension/);
  });

  it('normalizes line endings and a UTF-8 BOM before hashing', () => {
    const normalized = '\uFEFFHello\nWorld\n';
    const result = normalizeDocument(Buffer.from(`\uFEFFHello\r\nWorld\r\n`, 'utf8'));

    expect(result.text).toBe(normalized.slice(1));
    expect(result.bytes).toBe(Buffer.byteLength(normalized.slice(1), 'utf8'));
    expect(result.checksum).toBe(
      createHash('sha256').update(normalized.slice(1), 'utf8').digest('hex'),
    );
  });

  it('produces the same checksum for CRLF and LF versions of a document', () => {
    const lf = normalizeDocument(Buffer.from('one\ntwo\n', 'utf8'));
    const crlf = normalizeDocument(Buffer.from('one\r\ntwo\r\n', 'utf8'));

    expect(crlf.checksum).toBe(lf.checksum);
    expect(crlf.text).toBe(lf.text);
  });

  it('rejects empty, whitespace-only, invalid UTF-8, and binary content', () => {
    expect(() => normalizeDocument(Buffer.alloc(0))).toThrow(/empty/);
    expect(() => normalizeDocument(Buffer.from(' \n\t ', 'utf8'))).toThrow(/empty/);
    expect(() => normalizeDocument(Buffer.from([0xff, 0xfe, 0xfd]))).toThrow(/UTF-8/);
    expect(() => normalizeDocument(Buffer.from([0x68, 0x00, 0x69]))).toThrow(/binary/);
    expect(() => normalizeDocument(Buffer.from('a\u009fb', 'utf8'))).toThrow(/binary/);
  });

  it('enforces an optional byte limit', () => {
    expect(() => normalizeDocument(Buffer.from('12345', 'utf8'), 4)).toThrow(/exceeds/);
  });
});
