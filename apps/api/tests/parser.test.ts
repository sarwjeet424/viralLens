import { describe, expect, it } from 'vitest';
import { normalizeDocumentName } from '../src/services/ingestion.js';
import { parseDocumentBuffer } from '../src/services/parser.js';

describe('Document parser and version normalization', () => {
  it('separates Markdown headings, prose, and tables cleanly', async () => {
    const md = [
      '# Vendor SLA',
      '',
      'Service credits apply when monthly uptime falls below the threshold.',
      '',
      '| Tier | Uptime | Credit |',
      '| --- | --- | --- |',
      '| Gold | 99.9% | 10% |',
      '| Silver | 99.5% | 5% |',
    ].join('\n');

    const parsed = await parseDocumentBuffer(
      'sla.md',
      'text/markdown',
      Buffer.from(md, 'utf8')
    );

    expect(parsed.sections).toHaveLength(2);
    expect(parsed.sections[0].contentType).toBe('text');
    expect(parsed.sections[0].sectionTitle).toBe('Vendor SLA');
    expect(parsed.sections[1].contentType).toBe('table');
    expect(parsed.sections[1].content).toContain('| Gold | 99.9% | 10% |');
  });

  it('parses CSV spreadsheets into Markdown tables', async () => {
    const csv = 'Quarter,Revenue,Margin\nQ1,120000,42%\nQ2,145000,45%\n';
    const parsed = await parseDocumentBuffer(
      'financials.csv',
      'text/csv',
      Buffer.from(csv, 'utf8')
    );

    expect(parsed.sections).toHaveLength(1);
    expect(parsed.sections[0].contentType).toBe('table');
    expect(parsed.sections[0].content).toContain('| Quarter | Revenue | Margin |');
    expect(parsed.sections[0].content).toContain('| Q2 | 145000 | 45% |');
  });

  it('normalizes document names consistently for version matching', () => {
    expect(normalizeDocumentName('  Master  Contract.pdf ')).toBe('master contract.pdf');
    expect(normalizeDocumentName('Master Contract.PDF')).toBe('master contract.pdf');
  });
});
