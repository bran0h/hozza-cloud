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
