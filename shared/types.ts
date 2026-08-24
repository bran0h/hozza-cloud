export type FolderPermission = 'owner' | 'upload' | 'read'

export type FileStatus = 'pending' | 'ready' | 'failed'
export type PreviewStatus = 'none' | 'pending' | 'ready' | 'unsupported' | 'failed'

export interface UploadTicket {
  fileId: string
  uploadUrl: string
  /** Must be sent verbatim on the PUT — they are part of the signature. */
  headers: Record<string, string>
  expiresIn: number
  /**
   * Set instead of a single PUT for a file over the multipart threshold.
   *
   * **The server decides, not the client.** The threshold is a setting an admin
   * can change, and a client that made the choice itself would keep using
   * whichever it was built with. When this is present, `uploadUrl` is empty.
   */
  multipart?: MultipartPlan
}

export interface MultipartPlan {
  uploadId: string
  /** Every part is this size except the last. */
  partSize: number
  parts: Array<{ partNumber: number; url: string }>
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
export interface RowOwner {
  id: string
  email: string | null
  full_name: string | null
  avatar_url: string | null
}

export interface FolderRow {
  id: string
  name: string
  owner?: RowOwner | null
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
  owner?: RowOwner | null
  created_at: string
  updated_at: string
}

/** Response shape of the public-share listing endpoints. */
export interface ShareListing {
  permission: 'read' | 'upload'
  folder: { id: string; name: string; parentId: string | null }
  breadcrumbs: Array<{ id: string; name: string }>
  isRoot: boolean
  folders: FolderRow[]
  files: FileRow[]
  share: { permission: 'read' | 'upload'; expiresAt: string | null }
}
