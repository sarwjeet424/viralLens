import type { ChunkContentType } from '@virallens/shared';

export interface ParsedSection {
  pageNumber: number | null;
  sectionTitle: string | null;
  contentType: ChunkContentType;
  content: string;
}

export interface DocumentChunkInput {
  chunkIndex: number;
  pageNumber: number | null;
  sectionTitle: string | null;
  contentType: ChunkContentType;
  content: string;
  tokenEstimate: number;
}

export interface ChunkOptions {
  maxTextChars?: number;
  overlapChars?: number;
  maxTableChars?: number;
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

/**
 * Splits a large Markdown table at row boundaries while repeating the header
 * and separator lines on every chunk so each chunk remains self-contained.
 */
function splitTableMarkdown(tableMd: string, maxChars: number): string[] {
  const lines = tableMd
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l) => l.length > 0);

  if (lines.length === 0) return [];
  if (tableMd.length <= maxChars) return [lines.join('\n')];

  const hasSeparator = lines.length >= 2 && /^\|?[\s:|-]+\|/.test(lines[1]);
  const headerLines = hasSeparator ? lines.slice(0, 2) : [lines[0]];
  const dataLines = hasSeparator ? lines.slice(2) : lines.slice(1);

  if (dataLines.length === 0) return [lines.join('\n')];

  const headerBlock = headerLines.join('\n');
  const chunks: string[] = [];
  let currentRows: string[] = [];
  let currentLength = headerBlock.length;

  for (const row of dataLines) {
    const rowLen = row.length + 1;
    if (currentRows.length > 0 && currentLength + rowLen > maxChars) {
      chunks.push([headerBlock, ...currentRows].join('\n'));
      currentRows = [row];
      currentLength = headerBlock.length + rowLen;
    } else {
      currentRows.push(row);
      currentLength += rowLen;
    }
  }

  if (currentRows.length > 0) {
    chunks.push([headerBlock, ...currentRows].join('\n'));
  }

  return chunks;
}

/**
 * Splits prose into paragraph- and sentence-aware chunks with overlap.
 */
function splitProseText(text: string, maxChars: number, overlapChars: number): string[] {
  const cleaned = text.replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxChars) return [cleaned];

  const paragraphs = cleaned.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const units: string[] = [];

  for (const para of paragraphs) {
    if (para.length <= maxChars) {
      units.push(para);
    } else {
      // Split oversized paragraph by sentence boundary
      const sentences = para.split(/(?<=[.!?])\s+/).filter(Boolean);
      let buf = '';
      for (const sentence of sentences) {
        if (sentence.length > maxChars) {
          if (buf) {
            units.push(buf);
            buf = '';
          }
          for (let i = 0; i < sentence.length; i += maxChars - overlapChars) {
            units.push(sentence.slice(i, i + maxChars));
          }
        } else if (buf.length + sentence.length + 1 > maxChars) {
          units.push(buf);
          buf = sentence;
        } else {
          buf = buf ? `${buf} ${sentence}` : sentence;
        }
      }
      if (buf) units.push(buf);
    }
  }

  const chunks: string[] = [];
  let current = '';

  for (const unit of units) {
    if (!current) {
      current = unit;
      continue;
    }

    if (current.length + unit.length + 2 <= maxChars) {
      current = `${current}\n\n${unit}`;
    } else {
      chunks.push(current);
      const overlapTail =
        overlapChars > 0 && current.length > overlapChars
          ? current.slice(-overlapChars).replace(/^\S*\s+/, '')
          : '';
      current = overlapTail ? `${overlapTail}\n\n${unit}` : unit;
      if (current.length > maxChars) {
        current = unit;
      }
    }
  }

  if (current) chunks.push(current);
  return chunks;
}

/**
 * Converts parsed document sections into table-aware, metadata-enriched chunks.
 */
export function chunkParsedSections(
  sections: ParsedSection[],
  options: ChunkOptions = {}
): DocumentChunkInput[] {
  const maxTextChars = options.maxTextChars ?? 1200;
  const overlapChars = options.overlapChars ?? 180;
  const maxTableChars = options.maxTableChars ?? 1600;

  const result: DocumentChunkInput[] = [];
  let chunkIndex = 0;

  for (const section of sections) {
    const pieces =
      section.contentType === 'table'
        ? splitTableMarkdown(section.content, maxTableChars)
        : splitProseText(section.content, maxTextChars, overlapChars);

    for (const piece of pieces) {
      const trimmed = piece.trim();
      if (!trimmed) continue;
      result.push({
        chunkIndex: chunkIndex++,
        pageNumber: section.pageNumber,
        sectionTitle: section.sectionTitle,
        contentType: section.contentType,
        content: trimmed,
        tokenEstimate: estimateTokens(trimmed),
      });
    }
  }

  return result;
}
