'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckSquare,
  FileSpreadsheet,
  FileText,
  FileUp,
  Info,
  LogOut,
  Menu,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ChatMessageDTO,
  ChatSessionDTO,
  ChunkCitationDTO,
  DocumentDTO,
  UserDTO,
} from '@virallens/shared';
import {
  askQuestionStream,
  deleteChatSession,
  deleteDocument,
  listChatSessions,
  listDocuments,
  listSessionMessages,
  logout,
  uploadDocument,
} from '@/lib/api';
import { RichContent } from '@/lib/markdown';
import { DeleteConfirmDialog } from './DeleteConfirmDialog';
import { DocumentDetailDialog } from './DocumentDetailDialog';
import { SourceInspector } from './SourceInspector';

interface WorkspaceProps {
  user: UserDTO;
  onLoggedOut: () => void;
}

export function Workspace({ user, onLoggedOut }: WorkspaceProps) {
  const [documents, setDocuments] = useState<DocumentDTO[]>([]);
  const [sessions, setSessions] = useState<ChatSessionDTO[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<ChatMessageDTO[]>([]);
  const [scopedDocIds, setScopedDocIds] = useState<string[]>([]);

  const [selectedDocDetail, setSelectedDocDetail] = useState<DocumentDTO | null>(null);
  const [docPendingDelete, setDocPendingDelete] = useState<DocumentDTO | null>(null);
  const [deletingDoc, setDeletingDoc] = useState(false);

  const [activeCitations, setActiveCitations] = useState<ChunkCitationDTO[]>([]);
  const [selectedCitation, setSelectedCitation] = useState<ChunkCitationDTO | null>(null);

  const [question, setQuestion] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [uploadingName, setUploadingName] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [mobileLibOpen, setMobileLibOpen] = useState(false);
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const versionUploadTargetRef = useRef<string | undefined>(undefined);
  const chatBottomRef = useRef<HTMLDivElement>(null);

  const refreshAll = useCallback(async () => {
    const [docs, sess] = await Promise.all([listDocuments(), listChatSessions()]);
    setDocuments(docs);
    setSessions(sess);
  }, []);

  useEffect(() => {
    refreshAll().catch((err) => {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to load workspace');
    });
  }, [refreshAll]);

  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streaming]);

  async function handleSelectSession(session: ChatSessionDTO) {
    setActiveSessionId(session.id);
    setScopedDocIds(session.scopedDocumentIds);
    setMobileLibOpen(false);
    try {
      const msgs = await listSessionMessages(session.id);
      setMessages(msgs);
      const lastWithCitations = [...msgs]
        .reverse()
        .find((m) => m.role === 'assistant' && m.citations.length > 0);
      if (lastWithCitations) {
        setActiveCitations(lastWithCitations.citations);
        setSelectedCitation(lastWithCitations.citations[0] ?? null);
      } else {
        setActiveCitations([]);
        setSelectedCitation(null);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to load messages');
    }
  }

  function handleNewChat() {
    setActiveSessionId(undefined);
    setMessages([]);
    setActiveCitations([]);
    setSelectedCitation(null);
    setMobileLibOpen(false);
  }

  async function handleFilesSelected(files: FileList | null) {
    if (!files || files.length === 0) return;
    setErrorBanner(null);
    const replaceId = versionUploadTargetRef.current;
    versionUploadTargetRef.current = undefined;

    for (const file of Array.from(files)) {
      setUploadingName(file.name);
      try {
        const uploaded = await uploadDocument(file, replaceId);
        await refreshAll();
        setStatusBanner(
          replaceId
            ? `Updated "${uploaded.title}" to v${uploaded.activeVersion?.versionNumber ?? 2} — prior version excluded from answers.`
            : `Indexed "${uploaded.title}" (v${uploaded.activeVersion?.versionNumber ?? 1}, ${uploaded.activeVersion?.chunkCount ?? 0} chunks).`
        );
      } catch (err) {
        setErrorBanner(
          err instanceof Error ? err.message : `Failed to upload ${file.name}`
        );
      }
    }
    setUploadingName(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  async function handleConfirmDelete(doc: DocumentDTO) {
    setDeletingDoc(true);
    setErrorBanner(null);
    try {
      const result = await deleteDocument(doc.id);
      setDocuments((prev) => prev.filter((d) => d.id !== doc.id));
      setScopedDocIds((prev) => prev.filter((id) => id !== doc.id));
      setActiveCitations((prev) => prev.filter((c) => c.documentId !== doc.id));
      if (selectedCitation?.documentId === doc.id) {
        setSelectedCitation(null);
      }
      setDocPendingDelete(null);
      setStatusBanner(
        `Permanently deleted "${doc.title}" (${result.purgedVersions} version(s), ${result.purgedChunks} chunks, ${result.purgedFiles} file(s) purged).`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to delete document');
    } finally {
      setDeletingDoc(false);
    }
  }

  function toggleDocScope(docId: string) {
    setScopedDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    );
  }

  async function submitQuestion(textToAsk: string, overrideScope?: string[]) {
    const trimmed = textToAsk.trim();
    if (!trimmed || streaming) return;

    setErrorBanner(null);
    setQuestion('');
    setStreaming(true);

    const effectiveScope = overrideScope ?? scopedDocIds;
    const tempUserId = `temp-user-${Date.now()}`;
    const tempAssistantId = `temp-assistant-${Date.now()}`;

    const userMsg: ChatMessageDTO = {
      id: tempUserId,
      sessionId: activeSessionId ?? 'pending',
      role: 'user',
      content: trimmed,
      citations: [],
      abstained: false,
      createdAt: new Date().toISOString(),
    };

    const assistantPlaceholder: ChatMessageDTO = {
      id: tempAssistantId,
      sessionId: activeSessionId ?? 'pending',
      role: 'assistant',
      content: '',
      citations: [],
      abstained: false,
      createdAt: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, userMsg, assistantPlaceholder]);

    try {
      await askQuestionStream(
        {
          sessionId: activeSessionId,
          question: trimmed,
          scopedDocumentIds: effectiveScope,
        },
        (event) => {
          if (event.type === 'session') {
            setActiveSessionId(event.session.id);
            setSessions((prev) => {
              const exists = prev.some((s) => s.id === event.session.id);
              return exists ? prev : [event.session, ...prev];
            });
          } else if (event.type === 'citations') {
            setActiveCitations(event.citations);
            setSelectedCitation(event.citations[0] ?? null);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAssistantId ? { ...m, citations: event.citations } : m
              )
            );
          } else if (event.type === 'delta') {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAssistantId
                  ? { ...m, content: m.content + event.text }
                  : m
              )
            );
          } else if (event.type === 'done') {
            setMessages((prev) =>
              prev.map((m) => (m.id === tempAssistantId ? event.message : m))
            );
            if (event.message.citations.length > 0) {
              setActiveCitations(event.message.citations);
              setSelectedCitation(event.message.citations[0] ?? null);
            }
          } else if (event.type === 'error') {
            setErrorBanner(event.error);
          }
        }
      );
      await listChatSessions().then(setSessions);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to get answer');
      setMessages((prev) => prev.filter((m) => m.id !== tempAssistantId));
    } finally {
      setStreaming(false);
    }
  }

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    submitQuestion(question);
  }

  const allSuggestedQuestions = documents
    .flatMap((d) =>
      (d.activeVersion?.suggestedQuestions ?? []).map((q) => ({
        docId: d.id,
        docTitle: d.title,
        question: q,
      }))
    )
    .slice(0, 6);

  return (
    <div className="flex h-screen w-full overflow-hidden bg-slate-950 text-slate-100">
      {/* Left Sidebar: Documents & Sessions */}
      <aside
        aria-label="Document library and chat history"
        className={`${
          mobileLibOpen ? 'fixed inset-y-0 left-0 z-40 flex' : 'hidden'
        } w-80 shrink-0 flex-col border-r border-slate-800 bg-slate-900 lg:static lg:flex`}
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3.5">
          <div>
            <span className="text-sm font-semibold text-white">ViralLens DocChat</span>
            <p className="text-[11px] text-slate-400 truncate max-w-[13rem]">
              {user.name} ({user.email})
            </p>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={async () => {
                await logout();
                onLoggedOut();
              }}
              aria-label="Sign out"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setMobileLibOpen(false)}
              aria-label="Close sidebar"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Upload Button */}
        <div className="border-b border-slate-800 p-3">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdf,.docx,.xlsx,.xls,.csv,.md,.txt"
            className="visually-hidden"
            id="doc-upload-input"
            onChange={(e) => handleFilesSelected(e.target.files)}
          />
          <button
            type="button"
            disabled={Boolean(uploadingName)}
            onClick={() => {
              versionUploadTargetRef.current = undefined;
              fileInputRef.current?.click();
            }}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-indigo-500/50 bg-indigo-500/10 px-3 py-2.5 text-xs font-semibold text-indigo-200 transition hover:bg-indigo-500/20 disabled:opacity-60"
          >
            <FileUp className="h-4 w-4" aria-hidden="true" />
            {uploadingName ? `Indexing ${uploadingName}...` : 'Upload Documents'}
          </button>
          <p className="mt-1.5 text-center text-[11px] text-slate-500">
            PDF (tables supported), DOCX, XLSX, CSV, MD, TXT
          </p>
        </div>

        {/* Documents List */}
        <div className="flex-1 overflow-y-auto px-3 py-3 space-y-5">
          <section aria-labelledby="docs-heading">
            <div className="mb-2 flex items-center justify-between px-1">
              <h2
                id="docs-heading"
                className="text-xs font-semibold tracking-wider text-slate-400 uppercase"
              >
                Your Documents ({documents.length})
              </h2>
              {scopedDocIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setScopedDocIds([])}
                  className="text-[11px] text-indigo-400 hover:text-indigo-300"
                >
                  Clear filter
                </button>
              )}
            </div>

            {documents.length === 0 ? (
              <p className="rounded-lg border border-slate-800 bg-slate-950/50 p-3 text-xs text-slate-500">
                No documents yet. Upload a file above to get started.
              </p>
            ) : (
              <ul className="space-y-2">
                {documents.map((doc) => {
                  const active = doc.activeVersion;
                  const isScoped = scopedDocIds.includes(doc.id);
                  const isSheet = /\.(xlsx|xls|csv)$/i.test(doc.title);

                  return (
                    <li
                      key={doc.id}
                      className={`rounded-xl border p-2.5 transition ${
                        isScoped
                          ? 'border-indigo-500/60 bg-indigo-500/10'
                          : 'border-slate-800 bg-slate-950/50 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        <button
                          type="button"
                          onClick={() => toggleDocScope(doc.id)}
                          aria-label={
                            isScoped
                              ? `Remove ${doc.title} from search filter`
                              : `Filter chat to ${doc.title}`
                          }
                          className="mt-0.5 shrink-0 text-slate-400 hover:text-indigo-300"
                        >
                          {isScoped ? (
                            <CheckSquare className="h-4 w-4 text-indigo-400" aria-hidden="true" />
                          ) : (
                            <Square className="h-4 w-4" aria-hidden="true" />
                          )}
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            {isSheet ? (
                              <FileSpreadsheet
                                className="h-3.5 w-3.5 shrink-0 text-emerald-400"
                                aria-hidden="true"
                              />
                            ) : (
                              <FileText
                                className="h-3.5 w-3.5 shrink-0 text-sky-400"
                                aria-hidden="true"
                              />
                            )}
                            <span className="truncate text-xs font-medium text-white">
                              {doc.title}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] text-slate-400">
                            v{active?.versionNumber ?? 1} &middot;{' '}
                            {active?.pageCount ?? 1}p &middot; {active?.chunkCount ?? 0} chunks
                          </p>
                        </div>
                      </div>

                      <div className="mt-2 flex items-center justify-end gap-1 border-t border-slate-800/80 pt-1.5">
                        <button
                          type="button"
                          onClick={() => setSelectedDocDetail(doc)}
                          className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800 hover:text-white"
                        >
                          <Info className="h-3 w-3" aria-hidden="true" />
                          Brief &amp; Versions
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            versionUploadTargetRef.current = doc.id;
                            fileInputRef.current?.click();
                          }}
                          aria-label={`Upload newer version of ${doc.title}`}
                          className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-indigo-300 hover:bg-indigo-500/15"
                        >
                          <RefreshCw className="h-3 w-3" aria-hidden="true" />
                          New v
                        </button>
                        <button
                          type="button"
                          onClick={() => setDocPendingDelete(doc)}
                          aria-label={`Delete ${doc.title}`}
                          className="rounded p-1 text-slate-400 hover:bg-rose-500/15 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Chat Sessions */}
          <section aria-labelledby="chats-heading">
            <div className="mb-2 flex items-center justify-between px-1">
              <h2
                id="chats-heading"
                className="text-xs font-semibold tracking-wider text-slate-400 uppercase"
              >
                Conversations
              </h2>
              <button
                type="button"
                onClick={handleNewChat}
                className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                New
              </button>
            </div>
            <ul className="space-y-1">
              {sessions.map((s) => (
                <li key={s.id} className="group flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleSelectSession(s)}
                    className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition ${
                      activeSessionId === s.id
                        ? 'bg-slate-800 font-medium text-white'
                        : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'
                    }`}
                  >
                    <MessageSquare className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{s.title}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete conversation ${s.title}`}
                    onClick={async () => {
                      await deleteChatSession(s.id);
                      setSessions((prev) => prev.filter((item) => item.id !== s.id));
                      if (activeSessionId === s.id) handleNewChat();
                    }}
                    className="rounded p-1 text-slate-500 opacity-0 transition hover:text-rose-400 group-hover:opacity-100 focus-visible:opacity-100"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </aside>

      {/* Center Chat Area */}
      <main className="flex min-w-0 flex-1 flex-col bg-slate-950">
        <header className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileLibOpen(true)}
              aria-label="Open document library"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <div>
              <h1 className="text-sm font-semibold text-white">
                {scopedDocIds.length > 0
                  ? `Scoped to ${scopedDocIds.length} selected document(s)`
                  : `Querying all ${documents.length} active document(s)`}
              </h1>
              <p className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                Hybrid vector + keyword search &middot; Active versions only
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setMobileInspectorOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 lg:hidden"
          >
            <BookOpen className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
            Sources ({activeCitations.length})
          </button>
        </header>

        {/* Status / Error Announcements */}
        <div aria-live="polite" className="px-4 pt-2 empty:hidden">
          {statusBanner && (
            <div className="mb-2 flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
              <span>{statusBanner}</span>
              <button
                type="button"
                aria-label="Dismiss status message"
                onClick={() => setStatusBanner(null)}
                className="text-emerald-300 hover:text-white"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
          {errorBanner && (
            <div
              role="alert"
              className="mb-2 flex items-center justify-between rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
            >
              <span>{errorBanner}</span>
              <button
                type="button"
                aria-label="Dismiss error message"
                onClick={() => setErrorBanner(null)}
                className="text-rose-300 hover:text-white"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto px-4 py-6">
          {messages.length === 0 ? (
            <div className="mx-auto max-w-2xl py-8">
              <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-6">
                <h2 className="text-base font-semibold text-white">
                  Ask anything about your documents
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
                  Answers are grounded strictly in your latest active document versions,
                  complete with clickable page and table citations. If your documents
                  don&apos;t contain the answer, the assistant will abstain instead of
                  guessing.
                </p>

                {allSuggestedQuestions.length > 0 && (
                  <div className="mt-5">
                    <p className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold tracking-wider text-indigo-300 uppercase">
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      Suggested from your uploads
                    </p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {allSuggestedQuestions.map((item, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => submitQuestion(item.question)}
                          className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-left transition hover:border-indigo-500/50 hover:bg-indigo-500/10"
                        >
                          <p className="text-xs font-medium text-slate-200">
                            {item.question}
                          </p>
                          <p className="mt-1 truncate text-[11px] text-slate-500">
                            From {item.docTitle}
                          </p>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl space-y-5">
              {messages.map((msg) => (
                <article
                  key={msg.id}
                  className={`flex ${
                    msg.role === 'user' ? 'justify-end' : 'justify-start'
                  }`}
                >
                  <div
                    className={`max-w-[90%] rounded-2xl px-4 py-3 ${
                      msg.role === 'user'
                        ? 'bg-indigo-600 text-white'
                        : 'w-full border border-slate-800 bg-slate-900/80 text-slate-200'
                    }`}
                  >
                    {msg.role === 'assistant' && msg.abstained && (
                      <div className="mb-2 flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-200">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        Insufficient evidence in active documents — abstained rather than guessing
                      </div>
                    )}

                    {msg.content ? (
                      <RichContent
                        text={msg.content}
                        citations={msg.citations}
                        activeCitationIndex={selectedCitation?.index ?? null}
                        onSelectCitation={(c) => {
                          setActiveCitations(msg.citations);
                          setSelectedCitation(c);
                          setMobileInspectorOpen(true);
                        }}
                      />
                    ) : (
                      <p className="text-sm text-slate-400 animate-pulse">
                        Searching active documents...
                      </p>
                    )}

                    {msg.role === 'assistant' && msg.citations.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-1.5 border-t border-slate-800 pt-2.5">
                        {msg.citations.map((c) => (
                          <button
                            key={c.chunkId}
                            type="button"
                            onClick={() => {
                              setActiveCitations(msg.citations);
                              setSelectedCitation(c);
                              setMobileInspectorOpen(true);
                            }}
                            className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                              selectedCitation?.chunkId === c.chunkId
                                ? 'bg-indigo-600 text-white'
                                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                            }`}
                          >
                            [{c.index}] {c.documentTitle} (v{c.versionNumber}
                            {c.pageNumber ? `, p.${c.pageNumber}` : ''})
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </article>
              ))}
              <div ref={chatBottomRef} />
            </div>
          )}
        </div>

        {/* Composer */}
        <form
          onSubmit={handleFormSubmit}
          className="border-t border-slate-800 bg-slate-950 px-4 py-3"
        >
          <div className="mx-auto flex max-w-3xl items-end gap-2">
            <label htmlFor="chat-question-input" className="visually-hidden">
              Ask a question about your uploaded documents
            </label>
            <textarea
              id="chat-question-input"
              rows={2}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === 'Enter' &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  submitQuestion(question);
                }
              }}
              placeholder="Ask a question about your documents (Enter to send, Shift+Enter for newline)..."
              className="min-h-[48px] flex-1 resize-y rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-base text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
            />
            <button
              type="submit"
              disabled={streaming || !question.trim()}
              aria-label="Send question"
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </form>
      </main>

      {/* Right Pane: Source Inspector */}
      <div
        className={`${
          mobileInspectorOpen
            ? 'fixed inset-y-0 right-0 z-40 flex w-[min(92vw,24rem)]'
            : 'hidden'
        } lg:static lg:flex lg:w-96 lg:shrink-0`}
      >
        <div className="w-full">
          <SourceInspector
            citations={activeCitations}
            selectedCitation={selectedCitation}
            onSelectCitation={setSelectedCitation}
            onCloseMobile={() => setMobileInspectorOpen(false)}
          />
        </div>
      </div>

      {/* Native Accessible Modals */}
      <DocumentDetailDialog
        doc={selectedDocDetail}
        onClose={() => setSelectedDocDetail(null)}
        onAskQuestion={(q, docId) => {
          setScopedDocIds([docId]);
          submitQuestion(q, [docId]);
        }}
        onUploadNewVersion={(doc) => {
          versionUploadTargetRef.current = doc.id;
          fileInputRef.current?.click();
        }}
      />

      <DeleteConfirmDialog
        doc={docPendingDelete}
        deleting={deletingDoc}
        onCancel={() => setDocPendingDelete(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
