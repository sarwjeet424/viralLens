import { describe, expect, it } from 'vitest';
import {
  fuseHybridResults,
  shouldAbstainFromRetrieval,
  type HybridCandidate,
} from '../src/services/rag.js';

describe('Hybrid RRF retrieval and abstention gate', () => {
  it('boosts chunks appearing in both vector and full-text results via RRF', () => {
    const shared = {
      chunkId: 'chunk-shared',
      documentId: 'doc-1',
      versionId: 'ver-2',
      documentTitle: 'Contract.pdf',
      versionNumber: 2,
      pageNumber: 4,
      sectionTitle: 'Termination',
      contentType: 'text' as const,
      content: 'Either party may terminate with 30 days written notice.',
    };

    const vecOnly = {
      ...shared,
      chunkId: 'chunk-vec',
      similarityScore: 0.85,
    };

    const ftsOnly = {
      ...shared,
      chunkId: 'chunk-fts',
      ftsRank: 0.9,
    };

    const fused = fuseHybridResults(
      [vecOnly, { ...shared, similarityScore: 0.81 }],
      [ftsOnly, { ...shared, ftsRank: 0.7 }],
      60,
      5
    );

    expect(fused[0].chunkId).toBe('chunk-shared');
    expect(fused[0].similarityScore).toBe(0.81);
    expect(fused[0].ftsRank).toBe(0.7);
  });

  it('abstains when candidates are empty or fall below similarity and lexical thresholds', () => {
    expect(shouldAbstainFromRetrieval([], 0.35)).toBe(true);

    const weakCandidate: HybridCandidate = {
      chunkId: 'c1',
      documentId: 'd1',
      versionId: 'v1',
      documentTitle: 'Guide.pdf',
      versionNumber: 1,
      pageNumber: 1,
      sectionTitle: null,
      contentType: 'text',
      content: 'Unrelated content',
      similarityScore: 0.21,
      ftsRank: 0,
      rrfScore: 0.015,
    };

    expect(shouldAbstainFromRetrieval([weakCandidate], 0.35)).toBe(true);

    const strongLexical: HybridCandidate = { ...weakCandidate, ftsRank: 0.25 };
    expect(shouldAbstainFromRetrieval([strongLexical], 0.35)).toBe(false);
  });
});
