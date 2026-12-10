export type DocumentStatus = 'processing' | 'ready' | 'failed' | 'superseded';

export type ChunkContentType = 'text' | 'table';

export interface UserDTO {
  id: string;
  email: string;
  name: string;
  createdAt: string;
}

export interface AuthResponseDTO {
  user: UserDTO;
  token: string;
}

export interface DocumentVersionDTO {
  id: string;
  documentId: string;
  versionNumber: number;
  filename: string;
  mimeType: string;
  fileSize: number;
  sha256: string;
  status: DocumentStatus;
  errorMessage: string | null;
  summary: string | null;
  keyTopics: string[];
  suggestedQuestions: string[];
  pageCount: number;
  chunkCount: number;
  isActive: boolean;
  createdAt: string;
}

export interface DocumentDTO {
  id: string;
  title: string;
  normalizedName: string;
  currentVersionId: string | null;
  activeVersion: DocumentVersionDTO | null;
  versionCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ChunkCitationDTO {
  index: number;
  chunkId: string;
  documentId: string;
  versionId: string;
  documentTitle: string;
  versionNumber: number;
  pageNumber: number | null;
  sectionTitle: string | null;
  contentType: ChunkContentType;
  content: string;
  similarityScore: number;
  rrfScore: number;
}

export interface ChatMessageDTO {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  content: string;
  citations: ChunkCitationDTO[];
  abstained: boolean;
  createdAt: string;
}

export interface ChatSessionDTO {
  id: string;
  title: string;
  scopedDocumentIds: string[];
  createdAt: string;
  updatedAt: string;
}

export type ChatStreamEvent =
  | { type: 'session'; session: ChatSessionDTO }
  | { type: 'citations'; citations: ChunkCitationDTO[] }
  | { type: 'delta'; text: string }
  | { type: 'done'; message: ChatMessageDTO }
  | { type: 'error'; error: string };

export interface DeleteDocumentResultDTO {
  deleted: boolean;
  documentId: string;
  purgedVersions: number;
  purgedChunks: number;
  purgedFiles: number;
}
