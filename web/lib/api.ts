import type {
  AuditEntry,
  FileItem,
  Message,
  MessageContext,
  Overview,
  PinnedMessage,
  SessionPayload,
  Todo,
  TodoBrief,
  TodoInput,
  User,
} from './types';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string> | undefined) };
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetch(path, { credentials: 'same-origin', ...init, headers });

  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const error = (data as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiError(
      response.status,
      error?.code ?? 'request_failed',
      error?.message ?? `請求失敗（HTTP ${response.status}）`,
    );
  }
  return data as T;
}

const body = (value: unknown) => JSON.stringify(value);

export interface PresignResponse {
  fileId: string;
  upload: {
    url: string;
    method: 'PUT';
    headers: Record<string, string>;
    expiresIn: number;
    mode: 's3' | 'pg';
  };
}

export interface FileTarget {
  url: string;
  expiresIn: number;
  mode: 'presigned' | 'proxy';
  inline: boolean;
  preview: 'image' | 'audio' | 'video' | 'pdf' | 'text' | null;
}

export type AiPolishStyle = 'polish' | 'concise' | 'formal' | 'friendly';
export interface AiChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiStreamHandlers {
  /** 每收到一段就呼叫，參數是目前累積的全文。 */
  onText?: (text: string) => void;
  onMeta?: (meta: Record<string, unknown>) => void;
  /** 推理模型的思考過程（累積全文），只用來顯示進度。 */
  onThinking?: (thinking: string) => void;
  /** 回覆因長度上限被截斷（模型的 max_tokens 或系統的字數上限）。 */
  onTruncated?: () => void;
  signal?: AbortSignal;
}

/**
 * AI 回覆是 NDJSON 串流：meta → delta… → done，中途出錯以 error 結束。
 * 回傳完整文字；中途出錯時丟 ApiError（已收到的部分已經透過 onText 給出去）。
 */
async function streamAi(path: string, payload: unknown, handlers: AiStreamHandlers = {}): Promise<string> {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: handlers.signal,
  });
  if (!response.ok || !response.body) {
    let error: { code?: string; message?: string } | undefined;
    try {
      error = ((await response.json()) as { error?: { code?: string; message?: string } }).error;
    } catch {
      error = undefined;
    }
    throw new ApiError(response.status, error?.code ?? 'request_failed', error?.message ?? `請求失敗（HTTP ${response.status}）`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let text = '';
  let thinking = '';
  let finished = false;
  const handle = (line: string) => {
    if (!line.trim()) return;
    const event = JSON.parse(line) as { type: string; text?: string; code?: string; message?: string; truncated?: boolean };
    if (event.type === 'meta') handlers.onMeta?.(event);
    else if (event.type === 'thinking' && event.text) {
      thinking += event.text;
      handlers.onThinking?.(thinking);
    }
    else if (event.type === 'delta' && event.text) {
      text += event.text;
      handlers.onText?.(text);
    } else if (event.type === 'done') {
      finished = true;
      if (event.truncated) handlers.onTruncated?.();
    }
    else if (event.type === 'error') {
      throw new ApiError(502, event.code ?? 'ai_failed', event.message ?? 'AI 回覆中斷。');
    }
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    pending += decoder.decode(value, { stream: true });
    const lines = pending.split('\n');
    pending = lines.pop() ?? '';
    lines.forEach(handle);
  }
  handle(pending + decoder.decode());
  if (!finished) {
    throw new ApiError(
      502,
      'ai_incomplete',
      '連線在回覆完成前被切斷（部署平台的串流函式有執行時間上限，Netlify 為 60 秒）。已收到的內容已保留。',
    );
  }
  return text;
}

/** 回覆被截斷時給使用者看的提示。 */
export const AI_TRUNCATED_NOTICE = '回覆達到長度上限，後面被截斷了。';

export const api = {
  me: () => request<SessionPayload>('/api/auth/me'),
  login: (username: string, password: string) =>
    request<SessionPayload>('/api/auth/login', { method: 'POST', body: body({ username, password }) }),
  logout: () => request<{ ok: true }>('/api/auth/logout', { method: 'POST' }),
  changePassword: (currentPassword: string, nextPassword: string) =>
    request<{ ok: true }>('/api/auth/password', {
      method: 'POST',
      body: body({ currentPassword, nextPassword }),
    }),

  messages: (after?: string, limit = 80) =>
    request<{
      messages: Message[];
      pinned: PinnedMessage | null;
      todos?: TodoBrief;
      lastId: string;
      serverTime: string;
    }>(
      `/api/messages?limit=${limit}${after ? `&after=${encodeURIComponent(after)}` : ''}`,
    ),
  messagesBefore: (before: string, limit = 60) =>
    request<{ messages: Message[]; lastId: string; serverTime: string }>(
      `/api/messages?limit=${limit}&before=${encodeURIComponent(before)}`,
    ),
  sendMessage: (text: string) =>
    request<{ message: Message }>('/api/messages', { method: 'POST', body: body({ body: text }) }),
  deleteMessage: (id: string) => request<{ ok: true; id: string }>(`/api/messages/${id}`, { method: 'DELETE' }),
  pinMessage: (id: string) =>
    request<{ pinned: PinnedMessage | null }>(`/api/messages/${id}/pin`, { method: 'PUT' }),
  unpinMessage: () => request<{ pinned: null }>('/api/messages/pin', { method: 'DELETE' }),
  searchMessages: (query: { q: string; author?: string; filesOnly?: boolean; before?: string }) => {
    const params = new URLSearchParams({ q: query.q });
    if (query.author) params.set('author', query.author);
    if (query.filesOnly) params.set('files', '1');
    if (query.before) params.set('before', query.before);
    return request<{ results: Message[]; hasMore: boolean; nextBefore: string | null }>(
      `/api/messages/search?${params.toString()}`,
    );
  },
  messageContext: (id: string) => request<MessageContext>(`/api/messages/${id}/context`),

  files: () =>
    request<{ files: FileItem[]; totalBytes: number; storageDriver: 's3' | 'pg'; maxUploadBytes: number }>(
      '/api/files',
    ),
  presign: (name: string, size: number, mime: string, description: string) =>
    request<PresignResponse>('/api/files/presign', {
      method: 'POST',
      body: body({ name, size, mime, description }),
    }),
  completeFile: (fileId: string, caption = '') =>
    request<{ file: FileItem; message: Message }>(`/api/files/${fileId}/complete`, {
      method: 'POST',
      body: body({ caption }),
    }),
  fileUrl: (fileId: string) =>
    request<FileTarget>(`/api/files/${fileId}/url`),
  previewUrl: (fileId: string) => request<FileTarget>(`/api/files/${fileId}/url?inline=1`),
  deleteFile: (fileId: string) =>
    request<{ ok: true; id: string }>(`/api/files/${fileId}`, { method: 'DELETE' }),

  todos: (status: 'open' | 'done' = 'open') =>
    request<{ todos: Todo[]; openCount: number }>(`/api/todos${status === 'done' ? '?status=done' : ''}`),
  todoSummary: () => request<{ openCount: number; mineOpen: number }>('/api/todos/summary'),
  createTodo: (payload: TodoInput) =>
    request<{ todo: Todo; openCount: number }>('/api/todos', { method: 'POST', body: body(payload) }),
  updateTodo: (id: string, payload: TodoInput) =>
    request<{ todo: Todo; openCount: number }>(`/api/todos/${id}`, { method: 'PATCH', body: body(payload) }),
  deleteTodo: (id: string) =>
    request<{ ok: true; id: string; openCount: number }>(`/api/todos/${id}`, { method: 'DELETE' }),
  members: () => request<{ members: User[] }>('/api/members'),
  addMember: (payload: { username: string; displayName: string; password: string }) =>
    request<{ member: User }>('/api/members', { method: 'POST', body: body(payload) }),
  updateMember: (
    id: string,
    payload: { displayName?: string; password?: string; status?: 'active' | 'disabled' },
  ) => request<{ member: User }>(`/api/members/${id}`, { method: 'PATCH', body: body(payload) }),
  removeMember: (id: string) =>
    request<{ ok: true; id: string }>(`/api/members/${id}`, { method: 'DELETE' }),

  aiSummarize: (limit: number, handlers: AiStreamHandlers) => streamAi('/api/ai/summarize', { limit }, handlers),
  aiTranslate: (messageId: string, handlers: AiStreamHandlers, target?: string) =>
    streamAi('/api/ai/translate', { messageId, target }, handlers),
  aiPolish: (text: string, handlers: AiStreamHandlers, style: AiPolishStyle = 'polish') =>
    streamAi('/api/ai/polish', { text, style }, handlers),
  aiChat: (messages: AiChatMessage[], handlers: AiStreamHandlers) =>
    streamAi('/api/ai/chat', { messages }, handlers),

  overview: () => request<Overview>('/api/admin/overview'),
  audit: () => request<{ entries: AuditEntry[] }>('/api/admin/audit'),
};

/** 兩段式上傳：先取得預簽名網址，再把檔案直接送到物件儲存。描述必填。 */
export async function uploadFile(file: File, description: string): Promise<{ file: FileItem; message: Message }> {
  const presigned = await api.presign(
    file.name,
    file.size,
    file.type || 'application/octet-stream',
    description,
  );

  const response = await fetch(presigned.upload.url, {
    method: 'PUT',
    headers: presigned.upload.headers,
    body: file,
  });
  if (!response.ok) {
    throw new ApiError(
      response.status,
      'upload_failed',
      '檔案上傳失敗。若使用 S3 模式，請確認 bucket 的 CORS 允許 PUT。',
    );
  }
  return api.completeFile(presigned.fileId);
}

/** 取得短效網址後觸發下載。 */
export async function downloadFile(file: FileItem): Promise<void> {
  const target = await api.fileUrl(file.id);
  const anchor = document.createElement('a');
  anchor.href = target.url;
  anchor.download = file.name;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}
const previewCache = new Map<string, { target: Promise<FileTarget>; expiresAt: number }>();

/**
 * 取得 inline 預覽網址，並在效期內重複使用（聊天室裏同一張圖不用每次重新簽）。
 * `force` 用在圖片/影片載入失敗時重新取得。
 */
export function getPreviewTarget(fileId: string, force = false): Promise<FileTarget> {
  const cached = previewCache.get(fileId);
  if (!force && cached && cached.expiresAt > Date.now()) return cached.target;

  const target = api.previewUrl(fileId);
  const entry = { target, expiresAt: Number.POSITIVE_INFINITY };
  previewCache.set(fileId, entry);
  target.then(
    (value) => {
      // 提前 2 分鐘視為過期；proxy 模式（expiresIn 0）不會過期。
      entry.expiresAt = value.expiresIn > 0 ? Date.now() + (value.expiresIn - 120) * 1000 : Number.POSITIVE_INFINITY;
    },
    () => previewCache.delete(fileId),
  );
  return target;
}

export interface MediaInfo {
  kind: 'image' | 'audio' | 'video' | null;
  size: number | null;
  previewable: boolean;
  reason: 'too_large' | 'not_media' | 'unreachable' | null;
  limit: number;
}

/** 外鏈媒體經 Hush 代抓的網址：瀏覽器只連到自己的網站。 */
export function mediaProxyUrl(url: string): string {
  return `/api/media?url=${encodeURIComponent(url)}`;
}

const mediaInfoCache = new Map<string, Promise<MediaInfo | null>>();

/** 查詢外鏈是否為可預覽的媒體；同一個網址只查一次，失敗視為不可預覽。 */
export function getMediaInfo(url: string): Promise<MediaInfo | null> {
  let cached = mediaInfoCache.get(url);
  if (!cached) {
    cached = request<MediaInfo>(`/api/media/info?url=${encodeURIComponent(url)}`).catch(() => null);
    mediaInfoCache.set(url, cached);
  }
  return cached;
}
