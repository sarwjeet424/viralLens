'use client';

import React from 'react';
import { BookOpen, FileText, Table2, X } from 'lucide-react';
import type { ChunkCitationDTO } from '@virallens/shared';
import { RichContent } from '@/lib/markdown';

interface SourceInspectorProps {
  citations: ChunkCitationDTO[];
  selectedCitation: ChunkCitationDTO | null;
  onSelectCitation: (citation: ChunkCitationDTO) => void;
  onCloseMobile?: () => void;
}

export function SourceInspector({
  citations,
  selectedCitation,
  onSelectCitation,
  onCloseMobile,
}: SourceInspectorProps) {
  return (
    <aside
      aria-label="Source Inspector"
      className="flex h-full flex-col border-l border-slate-800 bg-slate-900/60"
    >
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-indigo-400" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-white">Source Inspector</h2>
        </div>
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close source inspector"
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {citations.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
          <div className="mb-3 rounded-full bg-slate-800/80 p-3 text-slate-400">
            <BookOpen className="h-6 w-6" aria-hidden="true" />
          </div>
          <p className="text-sm font-medium text-slate-300">No source selected</p>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">
            Ask a question or click any citation badge like{' '}
            <span className="rounded bg-indigo-500/20 px-1 py-0.5 text-indigo-300">
              [1]
            </span>{' '}
            to verify the exact page, table, and document version behind an answer.
          </p>
        </div>
      ) : (
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="flex gap-1.5 overflow-x-auto border-b border-slate-800 px-3 py-2">
            {citations.map((c) => {
              const active = selectedCitation?.chunkId === c.chunkId;
              return (
                <button
                  key={c.chunkId}
                  type="button"
                  onClick={() => onSelectCitation(c)}
                  className={`shrink-0 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                    active
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  [{c.index}] {c.pageNumber ? `p.${c.pageNumber}` : c.contentType}
                </button>
              );
            })}
          </div>

          {selectedCitation && (
            <div className="flex-1 overflow-y-auto p-4">
              <div className="mb-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-semibold text-white break-all">
                    {selectedCitation.documentTitle}
                  </p>
                  <span className="shrink-0 rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300 ring-1 ring-emerald-500/30">
                    v{selectedCitation.versionNumber} Active
                  </span>
                </div>

                <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-slate-400">
                  {selectedCitation.pageNumber && (
                    <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-200">
                      Page {selectedCitation.pageNumber}
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-slate-200">
                    {selectedCitation.contentType === 'table' ? (
                      <>
                        <Table2 className="h-3 w-3 text-amber-400" aria-hidden="true" />
                        Extracted Table
                      </>
                    ) : (
                      <>
                        <FileText className="h-3 w-3 text-sky-400" aria-hidden="true" />
                        Text Excerpt
                      </>
                    )}
                  </span>
                  {selectedCitation.similarityScore > 0 && (
                    <span className="rounded bg-slate-800 px-2 py-0.5">
                      Vector {(selectedCitation.similarityScore * 100).toFixed(0)}%
                    </span>
                  )}
                </div>

                {selectedCitation.sectionTitle && (
                  <p className="mt-2 text-xs text-indigo-300">
                    Section: {selectedCitation.sectionTitle}
                  </p>
                )}
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3.5 text-slate-200">
                <RichContent text={selectedCitation.content} />
              </div>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
