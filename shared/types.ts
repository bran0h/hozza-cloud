export type FolderPermission = 'owner' | 'upload' | 'read'

export type FileStatus = 'pending' | 'ready' | 'failed'
export type PreviewStatus = 'none' | 'pending' | 'ready' | 'unsupported' | 'failed'

export interface UploadTicket {
  fileId: string
  uploadUrl: string
  /** Must be sent verbatim on the PUT — they are part of the signature. */
  headers: Record<string, string>
  expiresIn: number
}

export interface FileRecord {
  id: string
  folder_id: string
  owner_id: string
  name: string
  extension: string | null
  mime_type: string
  size_bytes: number
  status: FileStatus
  width: number | null
  height: number | null
  duration_seconds: number | null
  preview_status: PreviewStatus
  created_at: string
  updated_at: string
}

/** Shape returned by GET /api/folders/:id for the browser listing. */
export interface FolderRow {
  id: string
  name: string
  /** Recursive: this folder and every descendant. Ready files only. */
  size_bytes: number
  file_count: number
  created_at: string
  updated_at: string
}

export interface FileRow {
  id: string
  name: string
  extension: string | null
  mime_type: string
  size_bytes: string | number
  status: string
  preview_status: string
  width: number | null
  height: number | null
  duration_seconds: number | null
  owner_id: string
  created_at: string
  updated_at: string
}
