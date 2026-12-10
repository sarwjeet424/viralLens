import { describe, expect, it } from 'vitest';
import { chunkParsedSections } from '../src/services/chunker.js';

describe('Table-aware chunker', () => {
  it('repeats Markdown table headers when splitting oversized tables across chunks', () => {
    const rows = Array.from({ length: 15 }, (_, i) => `| Item ${i + 1} | $${(i + 1) * 100} | Active |`);
    const tableContent = [
      '| Plan Name | Annual Cost | Status |',
      '| --- | --- | --- |',
      ...rows,
    ].join('\n');

    const chunks = chunkParsedSections(
      [
        {
          pageNumber: 3,
          sectionTitle: 'Pricing Schedule',
          contentType: 'table',
          content: tableContent,
        },
      ],
      { maxTableChars: 240 }
    );

    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.contentType).toBe('table');
      expect(chunk.pageNumber).toBe(3);
      expect(chunk.sectionTitle).toBe('Pricing Schedule');
      expect(chunk.content.startsWith('| Plan Name | Annual Cost | Status |\n| --- | --- | --- |')).toBe(
        true
      );
    }
  });

  it('keeps small tables intact in a single chunk and splits long prose with overlap', () => {
    const prose = Array.from(
      { length: 8 },
      (_, i) => `Paragraph ${i + 1}: This policy specifies strict vendor compliance requirements across all regions.`
    ).join('\n\n');

    const chunks = chunkParsedSections(
      [
        { pageNumber: 1, sectionTitle: 'Overview', contentType: 'text', content: prose },
        {
          pageNumber: 2,
          sectionTitle: 'SLA',
          contentType: 'table',
          content: '| Metric | Target |\n| --- | --- |\n| Uptime | 99.9% |',
        },
      ],
      { maxTextChars: 260, overlapChars: 40 }
    );

    expect(chunks.length).toBeGreaterThan(2);
    const tableChunk = chunks[chunks.length - 1];
    expect(tableChunk.contentType).toBe('table');
    expect(tableChunk.content).toContain('| Uptime | 99.9% |');
  });
});
