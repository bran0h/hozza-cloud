<script setup lang="ts">
import { NEllipsis, NText, NTooltip } from 'naive-ui'
import { folderColorHex } from '~~/shared/constants'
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
    owner?: { full_name?: string | null; email?: string | null; avatar_url?: string | null } | null
    /** Folders only: a palette key, or null for the default grey. */
    color?: string | null
    created_at: string
    updated_at: string
  }
  kind: 'folder' | 'file'
  selected?: boolean
}>()

const emit = defineEmits<{
  open: []
  select: [MouseEvent]
  contextmenu: [MouseEvent]
  dragstart: [DragEvent]
  dragend: []
  drop: [DragEvent]
  /** Files dropped from outside the browser, to be uploaded into this folder. */
  dropFiles: [DragEvent]
}>()

const drag = useItemDrag()

const over = ref(false)
// Files are not destinations; only a folder row can receive a drop.
const accepts = computed(() => props.kind === 'folder' && drag.canDropInto(props.item.id))
// Files can only be uploaded into a folder, never onto a file.
const acceptsFiles = computed(() => props.kind === 'folder')

function onDragOver(e: DragEvent) {
  /*
   * Two kinds of drag land here. An in-app one is a move; one carrying files
   * from the desktop is an upload into *this* folder rather than the one being
   * viewed, which is what dropping onto something means everywhere else.
   */
  if (isFileDrag(e) && acceptsFiles.value) {
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    over.value = true
    return
  }
  if (!isInternalDrag(e) || !accepts.value) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  over.value = true
}

function onDragEnd() {
  over.value = false
  emit('dragend')
}

function onDrop(e: DragEvent) {
  over.value = false

  if (isFileDrag(e) && acceptsFiles.value) {
    // Or the page's handler treats it as a drop on the current folder.
    e.preventDefault()
    e.stopPropagation()
    emit('dropFiles', e)
    return
  }

  if (!isInternalDrag(e) || !accepts.value) return
  // Or the page's upload handler treats it as files from the desktop.
  e.preventDefault()
  e.stopPropagation()
  emit('drop', e)
}

const { resolve } = useIcons()
const failed = ref(false)

const isFolder = computed(() => props.kind === 'folder')
// Files take their colour from their type icon; only folders carry an accent.
const accent = computed(() => (isFolder.value ? folderColorHex(props.item.color) : null))
const hasThumb = computed(() => props.item.preview_status === 'ready')
const iconUrl = computed(() =>
  isFolder.value
    ? '/icons/filetypes/folder.svg'
    : resolve(props.item.mime_type ?? '', props.item.extension ?? null),
)

const typeLabel = computed(() => {
  if (!isFolder.value)
    return formatFileType(props.item.mime_type ?? '', props.item.extension ?? null)
  const n = props.item.file_count ?? 0
  return n ? `Folder · ${n} file${n === 1 ? '' : 's'}` : 'Folder'
})

// Folders report the recursive size of their subtree, computed server-side by
// public.folder_child_sizes.
const sizeLabel = computed(() => formatBytes(props.item.size_bytes ?? 0))
const isPending = computed(() => props.item.status === 'pending')
const ownerLabel = computed(() => props.item.owner?.full_name || props.item.owner?.email || '—')

// Touch equivalent of the right-click menu.
const longPress = useLongPress((e) => emit('contextmenu', e))
</script>

<template>
  <div
    data-browser-item
    :title="item.name"
    class="browser-row"
    :class="{ 'is-selected': selected, 'opacity-60': isPending, 'is-drop-target': over }"
    role="button"
    tabindex="0"
    draggable="true"
    @dragstart="emit('dragstart', $event)"
    @dragend="onDragEnd"
    @dragover="onDragOver"
    @dragleave="over = false"
    @drop="onDrop"
    @click="$emit('select', $event)"
    @dblclick="$emit('open')"
    @keydown.enter="$emit('open')"
    @contextmenu.prevent.stop="emit('contextmenu', $event)"
    @touchstart.passive="longPress.onTouchstart"
    @touchmove.passive="longPress.onTouchmove"
    @touchend="longPress.onTouchend"
    @touchcancel="longPress.onTouchcancel"
    @click.capture="longPress.onClickCapture"
  >
    <div class="cell flex min-w-0 items-center gap-2.5 text-[13px]">
      <img
        v-if="hasThumb && !failed"
        :src="`/api/files/${item.id}/url?variant=thumb`"
        :alt="''"
        class="size-6 flex-none rounded object-cover"
        loading="lazy"
        decoding="async"
        @error="failed = true"
      />
      <BrowserFileTypeIcon
        v-else
        :src="iconUrl"
        class="size-6 flex-none"
        :style="accent ? { color: accent } : undefined"
      />
      <NEllipsis class="label">
        {{ item.name }}
      </NEllipsis>
    </div>
    <div class="cell min-w-0 text-[13px]">
      <NText depth="3">
        {{ typeLabel }}
      </NText>
    </div>
    <div class="cell min-w-0 overflow-hidden text-[13px] whitespace-nowrap text-ellipsis">
      <NTooltip v-if="item.owner?.email" :delay="500">
        <template #trigger>
          <NText depth="3">
            {{ ownerLabel }}
          </NText>
        </template>
        {{ item.owner.email }}
      </NTooltip>
      <NText v-else depth="3">
        {{ ownerLabel }}
      </NText>
    </div>
    <div class="cell min-w-0 text-right text-[13px] tabular-nums">
      <NText depth="3">
        {{ sizeLabel }}
      </NText>
    </div>
    <div class="cell min-w-0 text-[13px] tabular-nums">
      <NText depth="3">
        {{ formatDateTime(item.created_at) }}
      </NText>
    </div>
    <div class="cell min-w-0 text-[13px] tabular-nums">
      <NText depth="3">
        {{ formatDateTime(item.updated_at) }}
      </NText>
    </div>
    <button
      type="button"
      class="browser-kebab hover:bg-gray-500/18"
      aria-label="More actions"
      @click.stop="$emit('contextmenu', $event)"
      @dblclick.stop
    >
      <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">
        <circle cx="8" cy="3" r="1.5" />
        <circle cx="8" cy="8" r="1.5" />
        <circle cx="8" cy="13" r="1.5" />
      </svg>
    </button>
  </div>
</template>

<style scoped>
/*
 * Every cell is one line, always.
 *
 * `.cell` was a class with no rule behind it, so cells wrapped whenever their
 * content did not fit — "Folder · 12 files" in a 120px column, a long date in
 * 160px — and a wrapped cell makes that one row taller than its neighbours.
 * The list then reads as ragged rather than as a table, worst on mobile where
 * the columns are at their narrowest.
 *
 * The inner span needs its own rule: `overflow: hidden` on the cell clips the
 * text but cannot put an ellipsis on a child's overflow.
 */
.cell {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.cell :deep(*) {
  max-width: 100%;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.cell :deep(.n-text) {
  display: inline-block;
  vertical-align: bottom;
}

/*
 * The track definition stays in CSS: it must match .list-head exactly, and a
 * test asserts the two are byte-identical. Expressing it as an arbitrary
 * Tailwind value on both would make that comparison far harder to read.
 */
.browser-row {
  display: grid;
  grid-template-columns: minmax(260px, 1fr) 120px 150px 88px 160px 160px 36px;

  /* Matches .list-head — the two must stay in step or the header drifts. */
  min-width: 980px;
  /* Uniform rows even if something inside ever measures taller. */
  min-height: 44px;
  align-items: center;
  gap: 12px;
  padding: 8px 12px;
  border: 1px solid transparent;
  border-radius: 8px;
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  transition:
    background-color 0.12s,
    border-color 0.12s;
}
.browser-row:hover {
  background: rgb(128 128 128 / 8%);
}
.browser-row:focus-visible {
  outline: 2px solid var(--color-brand);
  outline-offset: -2px;
}
.browser-row.is-selected {
  border-color: var(--color-brand);
  background: rgb(59 130 246 / 8%);
}
</style>
