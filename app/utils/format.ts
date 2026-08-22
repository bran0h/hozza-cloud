export { formatBytes } from '~~/shared/format'

export function formatDuration(seconds: number | null): string | null {
  if (seconds == null || !Number.isFinite(seconds)) return null
  const s = Math.round(seconds)
  const m = Math.floor(s / 60)
  const h = Math.floor(m / 60)
  return h > 0
    ? `${h}:${String(m % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
    : `${m}:${String(s % 60).padStart(2, '0')}`
}

export function formatDate(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  const sameYear = d.getFullYear() === now.getFullYear()
  return d.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  })
}

/**
 * A short, human label for the list view's Type column. Raw MIME strings like
 * `application/vnd.openxmlformats-officedocument.wordprocessingml.document` are
 * useless in a table cell.
 */
const TYPE_LABELS: Record<string, string> = {
  'application/pdf': 'PDF',
  'application/zip': 'ZIP archive',
  'application/x-tar': 'TAR archive',
  'application/gzip': 'GZip archive',
  'application/x-7z-compressed': '7-Zip archive',
  'application/vnd.rar': 'RAR archive',
  'application/json': 'JSON',
  'text/plain': 'Text',
  'text/csv': 'CSV',
  'text/html': 'HTML',
  'image/svg+xml': 'SVG image',
}

const PREFIX_LABELS: Record<string, string> = {
  image: 'image',
  video: 'video',
  audio: 'audio',
  text: 'document',
  font: 'font',
}

export function formatFileType(mimeType: string, extension: string | null): string {
  const mime = (mimeType || '').toLowerCase()
  const exact = TYPE_LABELS[mime]
  if (exact) return exact

  const prefix = PREFIX_LABELS[mime.split('/')[0] ?? '']
  if (prefix) {
    // "PNG image" reads better than "image/png", and better than a bare "image".
    return extension ? `${extension.toUpperCase()} ${prefix}` : prefix
  }
  return extension ? `${extension.toUpperCase()} file` : 'File'
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}
