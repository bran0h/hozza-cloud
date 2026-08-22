<script setup lang="ts">
import { NEllipsis, NText } from 'naive-ui'
import { formatBytes, formatDateTime, formatFileType } from '~/utils/format'

const props = defineProps<{
  item: {
    id: string
    name: string
    extension?: string | null
    mime_type?: string
    size_bytes?: string | number
    file_count?: number
    preview_status?: string
    status?: string
    created_at: string
    updated_at: string
  }
  kind: 'folder' | 'file'
  selected?: boolean
}>()

defineEmits<{ open: [], select: [MouseEvent], contextmenu: [MouseEvent] }>()

const { resolve } = useIcons()
const failed = ref(false)

const isFolder = computed(() => props.kind === 'folder')
const hasThumb = computed(() => props.item.preview_status === 'ready')
const iconUrl = computed(() => isFolder.value
  ? '/icons/filetypes/folder.svg'
  : resolve(props.item.mime_type ?? '', props.item.extension ?? null))

const typeLabel = computed(() => {
  if (!isFolder.value) return formatFileType(props.item.mime_type ?? '', props.item.extension ?? null)
  const n = props.item.file_count ?? 0
  return n ? `Folder · ${n} file${n === 1 ? '' : 's'}` : 'Folder'
})

// Folders report the recursive size of their subtree, computed server-side by
// public.folder_child_sizes.
const sizeLabel = computed(() => formatBytes(props.item.size_bytes ?? 0))
const isPending = computed(() => props.item.status === 'pending')
</script>

<template>
  <div
    data-browser-item
    class="row"
    :class="{ selected, pending: isPending }"
    role="button"
    tabindex="0"
    @click="$emit('select', $event)"
    @dblclick="$emit('open')"
    @keydown.enter="$emit('open')"
    @contextmenu.prevent.stop="$emit('contextmenu', $event)"
  >
    <div class="cell name">
      <img
        v-if="hasThumb && !failed"
        :src="`/api/files/${item.id}/url?variant=thumb`"
        :alt="''"
        class="thumb"
        loading="lazy"
        decoding="async"
        @error="failed = true"
      >
      <img
        v-else
        :src="iconUrl"
        :alt="''"
        class="icon"
        aria-hidden="true"
      >
      <NEllipsis class="label">
        {{ item.name }}
      </NEllipsis>
    </div>
    <div class="cell type">
      <NText depth="3">
        {{ typeLabel }}
      </NText>
    </div>
    <div class="cell size">
      <NText depth="3">
        {{ sizeLabel }}
      </NText>
    </div>
    <div class="cell date">
      <NText depth="3">
        {{ formatDateTime(item.created_at) }}
      </NText>
    </div>
    <div class="cell date">
      <NText depth="3">
        {{ formatDateTime(item.updated_at) }}
      </NText>
    </div>
  </div>
</template>

<style scoped>
.row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 130px 90px 160px 160px;
  align-items: center;
  gap: 12px;
  padding: 8px 12px;
  border-radius: 8px;
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
  border: 1px solid transparent;
  transition: background-color .12s, border-color .12s;
}
.row:hover { background: rgba(128, 128, 128, .08); }
.row:focus-visible { outline: 2px solid #3b82f6; outline-offset: -2px; }
.row.selected { border-color: #3b82f6; background: rgba(59, 130, 246, .08); }
.row.pending { opacity: .6; }

.cell { min-width: 0; font-size: 13px; }
.name { display: flex; align-items: center; gap: 10px; }
.icon, .thumb { width: 24px; height: 24px; flex: none; }
.thumb { object-fit: cover; border-radius: 4px; }
.size { text-align: right; font-variant-numeric: tabular-nums; }
.date { font-variant-numeric: tabular-nums; }

/* Drop the least useful columns first as the viewport narrows, rather than
   letting the name — the only column you actually navigate by — get crushed. */
@media (max-width: 1100px) { .row { grid-template-columns: minmax(0, 1fr) 130px 90px 160px } .date:last-child { display: none } }
@media (max-width: 860px)  { .row { grid-template-columns: minmax(0, 1fr) 130px 90px } .date { display: none } }
@media (max-width: 620px)  { .row { grid-template-columns: minmax(0, 1fr) 90px } .type { display: none } }
</style>
