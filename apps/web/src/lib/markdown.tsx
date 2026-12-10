import React from 'react';
import type { ChunkCitationDTO } from '@virallens/shared';

interface RichContentProps {
  text: string;
  citations?: ChunkCitationDTO[];
  activeCitationIndex?: number | null;
  onSelectCitation?: (citation: ChunkCitationDTO) => void;
}

function renderInlineWithCitations(
  line: string,
  citations: ChunkCitationDTO[],
  activeCitationIndex: number | null | undefined,
  onSelectCitation?: (citation: ChunkCitationDTO) => void
): React.ReactNode[] {
  // Split on [1], [2], **bold**, `code`
  const tokenRegex = /(\[\d+\]|\*\*[^*]+\*\*|`[^`]+`)/g;
  const parts = line.split(tokenRegex);

  return parts.map((part, idx) => {
    const citeMatch = part.match(/^\[(\d+)\]$/);
    if (citeMatch) {
      const num = Number(citeMatch[1]);
      const matched = citations.find((c) => c.index === num);
      if (matched && onSelectCitation) {
        const isActive = activeCitationIndex === num;
        return (
          <button
            key={idx}
            type="button"
            onClick={() => onSelectCitation(matched)}
            className={`mx-0.5 inline-flex items-center rounded px-1.5 py-0.5 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-indigo-400 ${
              isActive
                ? 'bg-indigo-500 text-white shadow-sm'
                : 'bg-indigo-500/20 text-indigo-300 hover:bg-indigo-500/35'
            }`}
            aria-label={`Inspect source ${num}: ${matched.documentTitle}`}
          >
            [{num}]
          </button>
        );
      }
      return (
        <span
          key={idx}
          className="mx-0.5 inline-flex rounded bg-slate-800 px-1.5 py-0.5 text-xs font-medium text-slate-300"
        >
          {part}
        </span>
      );
    }

    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={idx} className="font-semibold text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }

    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={idx}
          className="rounded bg-slate-800/90 px-1.5 py-0.5 font-mono text-xs text-emerald-300"
        >
          {part.slice(1, -1)}
        </code>
      );
    }

    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function parseTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

/**
 * Safely renders prose, bullet lists, headings, and Markdown tables into
 * accessible semantic HTML without dangerouslySetInnerHTML.
 */
export function RichContent({
  text,
  citations = [],
  activeCitationIndex,
  onSelectCitation,
}: RichContentProps) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Markdown table block
    if (/^\|.*\|$/.test(trimmed)) {
      const tableLines: string[] = [];
      while (i < lines.length && /^\|.*\|$/.test(lines[i].trim())) {
        tableLines.push(lines[i].trim());
        i += 1;
      }

      if (tableLines.length >= 2) {
        const hasSep = /^\|?[\s:|-]+\|/.test(tableLines[1]);
        const headers = parseTableRow(tableLines[0]);
        const bodyRows = (hasSep ? tableLines.slice(2) : tableLines.slice(1)).map(
          parseTableRow
        );

        blocks.push(
          <div
            key={`tbl-${i}`}
            className="my-3 overflow-x-auto rounded-lg border border-slate-700/80 bg-slate-950/60"
          >
            <table className="min-w-full border-collapse text-left text-xs">
              <thead className="bg-slate-800/80 text-slate-200">
                <tr>
                  {headers.map((h, hIdx) => (
                    <th
                      key={hIdx}
                      scope="col"
                      className="border-b border-slate-700 px-3 py-2 font-semibold whitespace-nowrap"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 text-slate-300">
                {bodyRows.map((row, rIdx) => (
                  <tr key={rIdx} className="hover:bg-slate-800/30">
                    {headers.map((_, cIdx) => (
                      <td key={cIdx} className="px-3 py-2 align-top">
                        {renderInlineWithCitations(
                          row[cIdx] ?? '',
                          citations,
                          activeCitationIndex,
                          onSelectCitation
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
        continue;
      }
    }

    // Headings
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      blocks.push(
        <p key={`h-${i}`} className="mt-3 mb-1 text-sm font-semibold text-white">
          {renderInlineWithCitations(
            headingMatch[2],
            citations,
            activeCitationIndex,
            onSelectCitation
          )}
        </p>
      );
      i += 1;
      continue;
    }

    // Bullet lists
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="my-2 list-disc space-y-1 pl-5 text-sm leading-relaxed">
          {items.map((item, idx) => (
            <li key={idx}>
              {renderInlineWithCitations(
                item,
                citations,
                activeCitationIndex,
                onSelectCitation
              )}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Numbered lists
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="my-2 list-decimal space-y-1 pl-5 text-sm leading-relaxed">
          {items.map((item, idx) => (
            <li key={idx}>
              {renderInlineWithCitations(
                item,
                citations,
                activeCitationIndex,
                onSelectCitation
              )}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Paragraph
    blocks.push(
      <p key={`p-${i}`} className="my-1.5 text-sm leading-relaxed">
        {renderInlineWithCitations(
          trimmed,
          citations,
          activeCitationIndex,
          onSelectCitation
        )}
      </p>
    );
    i += 1;
  }

  return <div className="space-y-1">{blocks}</div>;
}
