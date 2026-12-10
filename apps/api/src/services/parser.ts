import path from 'node:path';
import mammoth from 'mammoth';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as XLSX from 'xlsx';
import type { ParsedSection } from './chunker.js';

export interface ParsedDocumentResult {
  pageCount: number;
  sections: ParsedSection[];
  plainPreview: string;
}

interface PdfCell {
  x: number;
  endX: number;
  text: string;
  height: number;
}

interface PdfLine {
  y: number;
  maxHeight: number;
  cells: PdfCell[];
}

function escapeMdCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
}

function rowsToMarkdownTable(rows: string[][]): string {
  if (rows.length === 0) return '';
  const colCount = Math.max(...rows.map((r) => r.length));
  if (colCount < 2) {
    return rows.map((r) => r.join(' ')).join('\n');
  }

  const normalizeRow = (r: string[]) => {
    const padded = [...r];
    while (padded.length < colCount) padded.push('');
    return `| ${padded.map(escapeMdCell).join(' | ')} |`;
  };

  const header = normalizeRow(rows[0]);
  const separator = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`;
  const body = rows.slice(1).map(normalizeRow);
  return [header, separator, ...body].join('\n');
}

function clusterColumnPositions(lines: PdfLine[]): number[] {
  const xs = lines
    .flatMap((l) => l.cells.map((c) => c.x))
    .sort((a, b) => a - b);
  const clusters: number[] = [];
  for (const x of xs) {
    const matchIdx = clusters.findIndex((c) => Math.abs(c - x) <= 24);
    if (matchIdx === -1) {
      clusters.push(x);
    } else {
      clusters[matchIdx] = (clusters[matchIdx] + x) / 2;
    }
  }
  return clusters.sort((a, b) => a - b);
}

function alignLineToColumns(line: PdfLine, columns: number[]): string[] {
  const row = Array.from({ length: columns.length }, () => '');
  for (const cell of line.cells) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < columns.length; i++) {
      const dist = Math.abs(cell.x - columns[i]);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    row[bestIdx] = row[bestIdx] ? `${row[bestIdx]} ${cell.text}` : cell.text;
  }
  return row;
}

/**
 * Extracts coordinate-aware text and reconstructs tables from a PDF buffer.
 */
async function parsePdfBuffer(buffer: Buffer): Promise<ParsedDocumentResult> {
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    disableFontFace: true,
    isEvalSupported: false,
    verbosity: 0,
  });

  const pdf = await loadingTask.promise;
  const pageCount = pdf.numPages;
  const sections: ParsedSection[] = [];
  let activeHeading: string | null = null;

  for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent();

    const rawItems: Array<{
      x: number;
      y: number;
      width: number;
      height: number;
      str: string;
    }> = [];

    for (const item of textContent.items) {
      if (!('str' in item) || !item.str.trim()) continue;
      const transform = item.transform as number[];
      const x = transform[4] ?? 0;
      const y = transform[5] ?? 0;
      const height = Math.abs(transform[3] ?? 10) || 10;
      const width = item.width ?? item.str.length * (height * 0.5);
      rawItems.push({ x, y, width, height, str: item.str });
    }

    if (rawItems.length === 0) continue;

    // Sort top-to-bottom (higher PDF y = higher on page), then left-to-right
    rawItems.sort((a, b) => {
      if (Math.abs(a.y - b.y) > 3.5) return b.y - a.y;
      return a.x - b.x;
    });

    // Compute median font height to identify headings
    const heights = rawItems.map((i) => i.height).sort((a, b) => a - b);
    const medianHeight = heights[Math.floor(heights.length / 2)] || 10;

    // Group items into horizontal lines
    const lines: PdfLine[] = [];
    for (const item of rawItems) {
      let line = lines.find((l) => Math.abs(l.y - item.y) <= 3.5);
      if (!line) {
        line = { y: item.y, maxHeight: item.height, cells: [] };
        lines.push(line);
      }
      line.maxHeight = Math.max(line.maxHeight, item.height);

      const prevCell = line.cells[line.cells.length - 1];
      // Merge horizontally adjacent tokens into the same cell; keep wide gaps as distinct columns
      const gapThreshold = Math.max(12, item.height * 1.15);
      if (prevCell && item.x - prevCell.endX < gapThreshold) {
        const needsSpace = item.x - prevCell.endX > 1.5;
        prevCell.text = `${prevCell.text}${needsSpace ? ' ' : ''}${item.str.trim()}`;
        prevCell.endX = Math.max(prevCell.endX, item.x + item.width);
        prevCell.height = Math.max(prevCell.height, item.height);
      } else {
        line.cells.push({
          x: item.x,
          endX: item.x + item.width,
          text: item.str.trim(),
          height: item.height,
        });
      }
    }

    // Partition lines into prose blocks and multi-column table blocks
    let proseBuffer: string[] = [];
    let tableBuffer: PdfLine[] = [];

    const flushProse = () => {
      const joined = proseBuffer.join('\n').trim();
      if (joined) {
        sections.push({
          pageNumber: pageNum,
          sectionTitle: activeHeading,
          contentType: 'text',
          content: joined,
        });
      }
      proseBuffer = [];
    };

    const flushTable = () => {
      if (tableBuffer.length >= 2) {
        const cols = clusterColumnPositions(tableBuffer);
        if (cols.length >= 2) {
          const rows = tableBuffer.map((l) => alignLineToColumns(l, cols));
          const md = rowsToMarkdownTable(rows);
          if (md) {
            sections.push({
              pageNumber: pageNum,
              sectionTitle: activeHeading,
              contentType: 'table',
              content: md,
            });
          }
          tableBuffer = [];
          return;
        }
      }
      // Fallback to prose if not a true multi-column table
      for (const l of tableBuffer) {
        proseBuffer.push(l.cells.map((c) => c.text).join('  '));
      }
      tableBuffer = [];
    };

    for (const line of lines) {
      const lineText = line.cells.map((c) => c.text).join(' ').trim();
      if (!lineText) continue;

      const isMultiColumn = line.cells.length >= 2;
      const looksLikeHeading =
        !isMultiColumn &&
        line.maxHeight >= medianHeight * 1.24 &&
        lineText.length >= 3 &&
        lineText.length <= 120;

      if (looksLikeHeading) {
        flushTable();
        flushProse();
        activeHeading = lineText;
        proseBuffer.push(lineText);
        continue;
      }

      if (isMultiColumn) {
        if (tableBuffer.length === 0) {
          flushProse();
        }
        tableBuffer.push(line);
      } else {
        if (tableBuffer.length > 0) {
          flushTable();
        }
        proseBuffer.push(lineText);
      }
    }

    flushTable();
    flushProse();
  }

  const plainPreview = sections
    .map((s) => s.content)
    .join('\n\n')
    .slice(0, 12000);

  return { pageCount, sections, plainPreview };
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function stripHtmlTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

async function parseDocxBuffer(buffer: Buffer): Promise<ParsedDocumentResult> {
  const { value: html } = await mammoth.convertToHtml({ buffer });
  const sections: ParsedSection[] = [];
  let activeHeading: string | null = null;

  const blockRegex = /(<h[1-4][^>]*>[\s\S]*?<\/h[1-4]>|<table[^>]*>[\s\S]*?<\/table>|<p[^>]*>[\s\S]*?<\/p>|<li[^>]*>[\s\S]*?<\/li>)/gi;
  let proseBuffer: string[] = [];

  const flushProse = () => {
    const text = proseBuffer.join('\n\n').trim();
    if (text) {
      sections.push({
        pageNumber: null,
        sectionTitle: activeHeading,
        contentType: 'text',
        content: text,
      });
    }
    proseBuffer = [];
  };

  const matches = html.match(blockRegex) ?? [];
  for (const block of matches) {
    const lower = block.toLowerCase();
    if (lower.startsWith('<h')) {
      flushProse();
      const title = stripHtmlTags(block);
      if (title) {
        activeHeading = title;
        proseBuffer.push(title);
      }
    } else if (lower.startsWith('<table')) {
      flushProse();
      const rowMatches = block.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) ?? [];
      const rows: string[][] = [];
      for (const tr of rowMatches) {
        const cellMatches = tr.match(/<t[hd][^>]*>[\s\S]*?<\/t[hd]>/gi) ?? [];
        const cells = cellMatches.map((c) => stripHtmlTags(c));
        if (cells.some(Boolean)) rows.push(cells);
      }
      const md = rowsToMarkdownTable(rows);
      if (md) {
        sections.push({
          pageNumber: null,
          sectionTitle: activeHeading,
          contentType: 'table',
          content: md,
        });
      }
    } else {
      const text = stripHtmlTags(block);
      if (text) proseBuffer.push(text);
    }
  }
  flushProse();

  if (sections.length === 0) {
    const raw = await mammoth.extractRawText({ buffer });
    if (raw.value.trim()) {
      sections.push({
        pageNumber: null,
        sectionTitle: null,
        contentType: 'text',
        content: raw.value.trim(),
      });
    }
  }

  return {
    pageCount: 1,
    sections,
    plainPreview: sections
      .map((s) => s.content)
      .join('\n\n')
      .slice(0, 12000),
  };
}

function parseSpreadsheetBuffer(buffer: Buffer): ParsedDocumentResult {
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  const sections: ParsedSection[] = [];

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: '',
      raw: false,
    });
    const stringRows = rows
      .map((r) => (Array.isArray(r) ? r.map((cell) => String(cell ?? '').trim()) : []))
      .filter((r) => r.some((cell) => cell.length > 0));

    if (stringRows.length === 0) continue;
    const md = rowsToMarkdownTable(stringRows);
    if (md) {
      sections.push({
        pageNumber: null,
        sectionTitle: `Sheet: ${sheetName}`,
        contentType: 'table',
        content: md,
      });
    }
  }

  return {
    pageCount: Math.max(1, sections.length),
    sections,
    plainPreview: sections
      .map((s) => s.content)
      .join('\n\n')
      .slice(0, 12000),
  };
}

function parseTextOrMarkdownBuffer(buffer: Buffer): ParsedDocumentResult {
  const raw = buffer.toString('utf8').replace(/\r\n/g, '\n');
  const lines = raw.split('\n');
  const sections: ParsedSection[] = [];

  let activeHeading: string | null = null;
  let proseLines: string[] = [];
  let tableLines: string[] = [];

  const flushProse = () => {
    const text = proseLines.join('\n').trim();
    if (text) {
      sections.push({
        pageNumber: null,
        sectionTitle: activeHeading,
        contentType: 'text',
        content: text,
      });
    }
    proseLines = [];
  };

  const flushTable = () => {
    const text = tableLines.join('\n').trim();
    if (text) {
      sections.push({
        pageNumber: null,
        sectionTitle: activeHeading,
        contentType: 'table',
        content: text,
      });
    }
    tableLines = [];
  };

  for (const line of lines) {
    const headingMatch = line.match(/^#{1,4}\s+(.+)$/);
    const isTableLine = /^\|.*\|$/.test(line.trim());

    if (headingMatch) {
      flushTable();
      flushProse();
      activeHeading = headingMatch[1].trim();
      proseLines.push(line);
    } else if (isTableLine) {
      if (tableLines.length === 0) flushProse();
      tableLines.push(line.trim());
    } else {
      if (tableLines.length > 0) flushTable();
      proseLines.push(line);
    }
  }

  flushTable();
  flushProse();

  return {
    pageCount: 1,
    sections,
    plainPreview: raw.slice(0, 12000),
  };
}

export const SUPPORTED_EXTENSIONS = new Set([
  '.pdf',
  '.docx',
  '.xlsx',
  '.xls',
  '.csv',
  '.md',
  '.txt',
]);

export async function parseDocumentBuffer(
  filename: string,
  mimeType: string,
  buffer: Buffer
): Promise<ParsedDocumentResult> {
  const ext = path.extname(filename).toLowerCase();

  if (ext === '.pdf' || mimeType === 'application/pdf') {
    return parsePdfBuffer(buffer);
  }
  if (
    ext === '.docx' ||
    mimeType ===
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return parseDocxBuffer(buffer);
  }
  if (
    ext === '.xlsx' ||
    ext === '.xls' ||
    ext === '.csv' ||
    mimeType.includes('spreadsheet') ||
    mimeType === 'text/csv'
  ) {
    return parseSpreadsheetBuffer(buffer);
  }
  if (ext === '.md' || ext === '.txt' || mimeType.startsWith('text/')) {
    return parseTextOrMarkdownBuffer(buffer);
  }

  throw new Error(
    `Unsupported file format (${ext || mimeType}). Supported formats: PDF, DOCX, XLSX, CSV, MD, TXT.`
  );
}
