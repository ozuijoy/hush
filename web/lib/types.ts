export type Role = 'admin' | 'member';

export interface User {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  status: 'active' | 'disabled';
  color: string;
  createdAt: string;
  lastSeenAt: string | null;
}

export interface FileItem {
  id: string;
  name: string;
  mime: string;
  size: number;
  description?: string | null;
  createdAt: string;
  uploader: { id: string; name: string; color: string } | null;
}

export interface Message {
  id: string;
  kind: 'text' | 'file' | 'system' | 'deleted';
  body: string | null;
  deleted: boolean;
  createdAt: string;
  author: { id: string; name: string; color: string } | null;
  file: { id: string; name: string; mime: string; size: number; deleted: boolean } | null;
  pending?: boolean;
}

export interface PinnedMessage {
  message: Message;
  pinnedAt: string;
  pinnedBy: string | null;
}

export interface MessageContext {
  messages: Message[];
  targetId: string;
  hasOlder: boolean;
  hasNewer: boolean;
}

export interface AppConfig {
  appName: string;
  storageDriver: 's3' | 'pg';
  maxUploadBytes: number;
  sessionDays: number;
  aiEnabled: boolean;
}

export interface SessionPayload {
  user: User | null;
  config: AppConfig;
  setup: { hasAdmin: boolean; adminConfigured: boolean };
}

export interface AuditEntry {
  id: string;
  actorName: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  detail: unknown;
  createdAt: string;
}

export interface Overview {
  stats: { members: number; messages: number; files: number; bytes: number; sessions: number };
  config: AppConfig;
  schemaVersion: number;
}
export interface Todo {
  id: string;
  title: string;
  note: string | null;
  /** YYYY-MM-DD，沒有到期日時為 null。 */
  dueDate: string | null;
  messageId: string | null;
  createdAt: string;
  done: boolean;
  doneAt: string | null;
  doneBy: string | null;
  assignee: { id: string; name: string; color: string } | null;
  creator: { id: string; name: string } | null;
}

export interface TodoBrief {
  openCount: number;
  next: Todo | null;
}

export interface TodoInput {
  title?: string;
  note?: string | null;
  dueDate?: string | null;
  assigneeId?: string | null;
  messageId?: string | null;
  done?: boolean;
}

export type View = 'chat' | 'todos' | 'files' | 'members' | 'admin';
