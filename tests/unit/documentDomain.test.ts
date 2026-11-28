import { describe, expect, it } from 'vitest';

import { DOCUMENT_STATUSES, isDocumentStatus } from '../../src/domain/document.js';

describe('document status', () => {
  it('recognizes every declared status', () => {
    for (const status of DOCUMENT_STATUSES) {
      expect(isDocumentStatus(status)).toBe(true);
    }
  });

  it('rejects unknown statuses', () => {
    expect(isDocumentStatus('READY ')).toBe(false);
    expect(isDocumentStatus('QUEUED')).toBe(false);
    expect(isDocumentStatus('')).toBe(false);
  });
});
