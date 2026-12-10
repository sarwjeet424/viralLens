'use client';

import React, { useEffect, useRef } from 'react';
import { Trash2 } from 'lucide-react';
import type { DocumentDTO } from '@virallens/shared';

interface DeleteConfirmDialogProps {
  doc: DocumentDTO | null;
  deleting: boolean;
  onCancel: () => void;
  onConfirm: (doc: DocumentDTO) => void;
}

export function DeleteConfirmDialog({
  doc,
  deleting,
  onCancel,
  onConfirm,
}: DeleteConfirmDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (doc) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [doc]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleClose = () => {
      dialog.returnValue = '';
      onCancel();
    };
    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, [onCancel]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="delete-doc-title"
      className="m-auto w-[min(92vw,28rem)] rounded-2xl border border-slate-700 bg-slate-900 p-6 text-slate-100 shadow-2xl"
    >
      {doc && (
        <div>
          <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-rose-500/15 text-rose-400">
            <Trash2 className="h-5 w-5" aria-hidden="true" />
          </div>
          <h1 id="delete-doc-title" className="text-base font-semibold text-white">
            Permanently delete &ldquo;{doc.title}&rdquo;?
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-300">
            This hard-deletes all {doc.versionCount} version(s), extracted text chunks,
            vector embeddings, and the stored raw file(s). Once deleted, this data is
            completely gone and cannot be recovered or queried.
          </p>

          <div className="mt-6 flex justify-end gap-3">
            <button
              type="button"
              autoFocus
              disabled={deleting}
              onClick={() => dialogRef.current?.close()}
              className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-700"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={() => onConfirm(doc)}
              className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-60"
            >
              {deleting ? 'Purging...' : 'Delete permanently'}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
