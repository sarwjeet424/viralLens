import type {
  AuthResponseDTO,
  ChatMessageDTO,
  ChatSessionDTO,
  ChatStreamEvent,
  DeleteDocumentResultDTO,
  DocumentDTO,
  DocumentVersionDTO,
  UserDTO,
} from '@virallens/shared';

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '') || 'http://localhost:4000';

const TOKEN_STORAGE_KEY = 'virallens_auth_token';

export function getStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  if (token) {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers);
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (!(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data?.error) message = data.error;
    } catch {
      // ignore non-json error body
    }
    throw new Error(message);
  }

  return (await res.json()) as T;
}

export async function signup(payload: {
  name: string;
  email: string;
  password: string;
}): Promise<AuthResponseDTO> {
  const data = await apiFetch<AuthResponseDTO>('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  setStoredToken(data.token);
  return data;
}

export async function login(payload: {
  email: string;
  password: string;
}): Promise<AuthResponseDTO> {
  const data = await apiFetch<AuthResponseDTO>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  setStoredToken(data.token);
  return data;
}

export async function logout(): Promise<void> {
  try {
    await apiFetch('/api/auth/logout', { method: 'POST' });
  } finally {
    setStoredToken(null);
  }
}

export async function getMe(): Promise<{ user: UserDTO }> {
  return apiFetch<{ user: UserDTO }>('/api/auth/me');
}

export async function listDocuments(): Promise<DocumentDTO[]> {
  const data = await apiFetch<{ documents: DocumentDTO[] }>('/api/documents');
  return data.documents;
}

export async function getDocumentVersions(
  documentId: string
): Promise<DocumentVersionDTO[]> {
  const data = await apiFetch<{ versions: DocumentVersionDTO[] }>(
    `/api/documents/${documentId}/versions`
  );
  return data.versions;
}

/**
 * Smart upload: uses Supabase Storage signed URL when configured in production
 * (bypasses Vercel's 4.5MB serverless payload limit), or falls back to direct
 * multipart Express upload in local dev.
 */
export async function uploadDocument(
  file: File,
  replaceDocumentId?: string
): Promise<DocumentDTO> {
  const uploadUrlRes = await apiFetch<{
    mode: 'supabase' | 'direct';
    storagePath: string;
    signedUrl?: string;
    token?: string;
  }>('/api/documents/upload-url', {
    method: 'POST',
    body: JSON.stringify({
      filename: file.name,
      mimeType: file.type || 'application/octet-stream',
      fileSize: file.size,
    }),
  });

  if (uploadUrlRes.mode === 'supabase' && uploadUrlRes.signedUrl) {
    const form = new FormData();
    form.append('cacheControl', '3600');
    form.append('', file);

    const putRes = await fetch(uploadUrlRes.signedUrl, {
      method: 'PUT',
      body: form,
    });

    if (!putRes.ok) {
      throw new Error(`Storage upload failed (${putRes.status})`);
    }

    const ingestRes = await apiFetch<{ document: DocumentDTO }>('/api/documents/ingest', {
      method: 'POST',
      body: JSON.stringify({
        storagePath: uploadUrlRes.storagePath,
        filename: file.name,
        mimeType: file.type || 'application/octet-stream',
        fileSize: file.size,
        replaceDocumentId,
      }),
    });
    return ingestRes.document;
  }

  const formData = new FormData();
  formData.append('file', file);
  if (replaceDocumentId) {
    formData.append('replaceDocumentId', replaceDocumentId);
  }

  const directRes = await apiFetch<{ document: DocumentDTO }>('/api/documents/upload', {
    method: 'POST',
    body: formData,
  });
  return directRes.document;
}

export async function deleteDocument(
  documentId: string
): Promise<DeleteDocumentResultDTO> {
  return apiFetch<DeleteDocumentResultDTO>(`/api/documents/${documentId}`, {
    method: 'DELETE',
  });
}

export async function listChatSessions(): Promise<ChatSessionDTO[]> {
  const data = await apiFetch<{ sessions: ChatSessionDTO[] }>('/api/chat/sessions');
  return data.sessions;
}

export async function createChatSession(payload?: {
  title?: string;
  scopedDocumentIds?: string[];
}): Promise<ChatSessionDTO> {
  const data = await apiFetch<{ session: ChatSessionDTO }>('/api/chat/sessions', {
    method: 'POST',
    body: JSON.stringify(payload ?? {}),
  });
  return data.session;
}

export async function deleteChatSession(sessionId: string): Promise<void> {
  await apiFetch(`/api/chat/sessions/${sessionId}`, { method: 'DELETE' });
}

export async function listSessionMessages(
  sessionId: string
): Promise<ChatMessageDTO[]> {
  const data = await apiFetch<{ messages: ChatMessageDTO[] }>(
    `/api/chat/sessions/${sessionId}/messages`
  );
  return data.messages;
}

export async function askQuestionStream(
  payload: {
    sessionId?: string;
    question: string;
    scopedDocumentIds?: string[];
  },
  onEvent: (event: ChatStreamEvent) => void
): Promise<void> {
  const token = getStoredToken();
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(`${API_BASE}/api/chat/ask`, {
    method: 'POST',
    headers,
    credentials: 'include',
    body: JSON.stringify(payload),
  });

  if (!res.ok || !res.body) {
    let message = `Chat request failed (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data?.error) message = data.error;
    } catch {
      // ignore
    }
    throw new Error(message);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split('\n\n');
    buffer = parts.pop() ?? '';

    for (const part of parts) {
      const line = part
        .split('\n')
        .find((l) => l.startsWith('data: '));
      if (!line) continue;
      const jsonStr = line.slice(6).trim();
      if (!jsonStr) continue;
      const parsed = JSON.parse(jsonStr) as ChatStreamEvent;
      onEvent(parsed);
    }
  }
}
