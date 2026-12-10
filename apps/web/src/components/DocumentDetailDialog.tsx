'use client';

import React, { useEffect, useRef, useState } from 'react';
import { History, Sparkles, Upload, X } from 'lucide-react';
import type { DocumentDTO, DocumentVersionDTO } from '@virallens/shared';
import { getDocumentVersions } from '@/lib/api';

interface DocumentDetailDialogProps {
  doc: DocumentDTO | null;
  onClose: () => void;
  onAskQuestion: (question: string, docId: string) => void;
  onUploadNewVersion: (doc: DocumentDTO) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function DocumentDetailDialog({
  doc,
  onClose,
  onAskQuestion,
  onUploadNewVersion,
}: DocumentDetailDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [versions, setVersions] = useState<DocumentVersionDTO[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (doc) {
      if (!dialog.open) dialog.showModal();
      setLoadingVersions(true);
      getDocumentVersions(doc.id)
        .then(setVersions)
        .catch(() => setVersions([]))
        .finally(() => setLoadingVersions(false));
    } else if (dialog.open) {
      dialog.close();
    }
  }, [doc]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleClose = () => {
      dialog.returnValue = '';
      onClose();
    };
    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, [onClose]);

  const active = doc?.activeVersion;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="doc-detail-title"
      className="m-auto w-[min(92vw,42rem)] rounded-2xl border border-slate-700 bg-slate-900 p-0 text-slate-100 shadow-2xl"
    >
      {doc && (
        <div className="flex max-h-[85vh] flex-col">
          <div className="flex items-start justify-between gap-4 border-b border-slate-800 px-6 py-4">
            <div>
              <h1 id="doc-detail-title" className="text-lg font-semibold text-white break-all">
                {doc.title}
              </h1>
              <p className="mt-0.5 text-xs text-slate-400">
                Active: v{active?.versionNumber ?? 1} &middot; {active?.pageCount ?? 1} page(s) &middot;{' '}
                {active?.chunkCount ?? 0} indexed chunks
              </p>
            </div>
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              aria-label="Close document details"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          <div className="space-y-6 overflow-y-auto px-6 py-5">
            {active?.summary && (
              <section>
                <h2 className="mb-2 flex items-center gap-2 text-xs font-semibold tracking-wider text-indigo-300 uppercase">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  Document Overview
                </h2>
                <p className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 text-sm leading-relaxed text-slate-200">
                  {active.summary}
                </p>
                {active.keyTopics.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {active.keyTopics.map((topic) => (
                      <span
                        key={topic}
                        className="rounded-full bg-slate-800 px-2.5 py-0.5 text-xs text-slate-300"
                      >
                        {topic}
                      </span>
                    ))}
                  </div>
                )}
              </section>
            )}

            {active && active.suggestedQuestions.length > 0 && (
              <section>
                <h2 className="mb-2 text-xs font-semibold tracking-wider text-slate-400 uppercase">
                  Suggested Questions
                </h2>
                <div className="space-y-2">
                  {active.suggestedQuestions.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => {
                        dialogRef.current?.close();
                        onAskQuestion(q, doc.id);
                      }}
                      className="block w-full rounded-lg border border-slate-800 bg-slate-950/60 px-3.5 py-2.5 text-left text-sm text-indigo-200 transition hover:border-indigo-500/50 hover:bg-indigo-500/10"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </section>
            )}

            <section>
              <div className="mb-2 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-xs font-semibold tracking-wider text-slate-400 uppercase">
                  <History className="h-3.5 w-3.5" aria-hidden="true" />
                  Version History
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    dialogRef.current?.close();
                    onUploadNewVersion(doc);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  Upload Newer Version
                </button>
              </div>

              {loadingVersions ? (
                <p className="text-xs text-slate-400">Loading version history...</p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-800">
                  <table className="min-w-full text-left text-xs">
                    <thead className="bg-slate-800/70 text-slate-300">
                      <tr>
                        <th scope="col" className="px-3 py-2 font-semibold">
                          Version
                        </th>
                        <th scope="col" className="px-3 py-2 font-semibold">
                          Status
                        </th>
                        <th scope="col" className="px-3 py-2 font-semibold">
                          Size / Chunks
                        </th>
                        <th scope="col" className="px-3 py-2 font-semibold">
                          SHA-256
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800 bg-slate-950/50 text-slate-300">
                      {versions.map((v) => (
                        <tr key={v.id}>
                          <td className="px-3 py-2 font-medium text-white">
                            v{v.versionNumber}
                          </td>
                          <td className="px-3 py-2">
                            {v.isActive ? (
                              <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                                Active (Searchable)
                              </span>
                            ) : (
                              <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-400">
                                Superseded (Excluded)
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            {formatBytes(v.fileSize)} &middot; {v.chunkCount} chunks
                          </td>
                          <td className="px-3 py-2 font-mono text-[11px] text-slate-400">
                            {v.sha256.slice(0, 12)}...
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </dialog>
  );
}
