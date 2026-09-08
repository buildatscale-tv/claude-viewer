// Shapes found in a claude.ai account export. Every field is optional where the
// export is inconsistent, because an older or newer export may drop one.
//
// The Claude Code session shapes are a separate source and live in codeTypes.ts.

import type { CodeManifest } from './codeTypes'

export type ContentBlock = {
  type: string
  text?: string
  thinking?: string
  title?: string
  name?: string
  id?: string | null
  input?: unknown
  content?: unknown
  is_error?: boolean | null
  tool_use_id?: string | null
  start_timestamp?: string | null
  stop_timestamp?: string | null
  summaries?: { summary?: string }[]
  citations?: unknown[]
  [key: string]: unknown
}

export type Attachment = {
  file_name?: string
  file_size?: number
  file_type?: string
  extracted_content?: string
}

export type MessageFile = {
  file_uuid?: string
  file_name?: string
}

export type ChatMessage = {
  uuid: string
  text: string
  content: ContentBlock[] | null
  sender: 'human' | 'assistant' | string
  created_at: string
  updated_at: string
  attachments: Attachment[] | null
  files: MessageFile[] | null
  parent_message_uuid?: string
}

export type Conversation = {
  uuid: string
  name: string
  summary: string
  created_at: string
  updated_at: string
  account?: { uuid: string }
  chat_messages: ChatMessage[]
}

/** One row of the index built from conversations.json. */
export type ConversationMeta = {
  /** Position in the top level array, which is what a reference points at. */
  index: number
  uuid: string
  name: string
  summary: string
  created_at: string
  updated_at: string
  messageCount: number
  preview: string
  /** Byte offset of the opening brace inside conversations.json. */
  start: number
  /** Byte offset just past the closing brace. */
  end: number
}

export type ProjectDoc = {
  uuid: string
  filename: string
  content: string
  created_at?: string
}

export type Project = {
  uuid: string
  name: string
  description?: string
  is_private?: boolean
  is_starter_project?: boolean
  prompt_template?: string
  created_at?: string
  updated_at?: string
  creator?: { uuid: string; full_name: string }
  docs: ProjectDoc[]
}

/** One markdown file from the newer memory store inside memories.json. */
export type MemoryFile = {
  path: string
  content: string
  updated_at?: string
}

export type MemoriesRecord = {
  conversations_memory?: string
  project_memories?: Record<string, string>
  memory_files?: MemoryFile[]
  account_uuid?: string
}

/**
 * Older exports wrap the record in a one-element array. Current ones are the
 * record itself, and add `memory_files`.
 */
export type MemoriesFile = MemoriesRecord | MemoriesRecord[]

export type LoginEvent = {
  account_uuid?: string
  timestamp: string
  ip_address?: string
  method?: string
  user_agent?: {
    browser_family?: string
    browser_version?: string
    os_family?: string
    os_version?: string
    device_family?: string
  }
  location_info?: { country?: string | null; region?: string | null; city?: string | null }
}

export type User = {
  uuid: string
  full_name?: string
  email_address?: string
  verified_phone_number?: string
}

export type ExportFileInfo = {
  name: string
  path: string
  size: number
  mtime: number
}

export type Manifest = {
  /** False when no export folder is set, which opens the setup screen. */
  configured: boolean
  root: string
  /** How the folder was chosen: flag, environment, saved, found, or none. */
  source: string
  /** Folders searched, listed on the setup screen. */
  tried?: string[]
  /** The file that marks a folder as an export. */
  marker: string
  /** Absent until a folder is set, so every reader must guard. */
  files?: {
    conversations: ExportFileInfo | null
    memories: ExportFileInfo | null
    users: ExportFileInfo | null
    login_history: ExportFileInfo | null
  }
  projects?: ExportFileInfo[]
  /**
   * The Claude Code sessions on this machine, which are a separate source with
   * its own folder. Absent on a server that only serves an export, so every
   * reader must guard. The two sources are independently optional and neither
   * missing may break the other.
   */
  codeSessions?: CodeManifest
}
