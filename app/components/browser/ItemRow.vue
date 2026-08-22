<script setup lang="ts">
import { NEllipsis, NText, NTooltip } from 'naive-ui'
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
    created_at: string
    updated_at: string
  }
  kind: 'folder' | 'file'
  selected?: boolean
}>()

const emit = defineEmits<{ open: []; select: [MouseEvent]; contextmenu: [MouseEvent] }>()

const { resolve } = useIcons()
const failed = ref(false)

const isFolder = computed(() => props.kind === 'folder')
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
    class="row"
    :class="{ selected, pending: isPending }"
    role="button"
    tabindex="0"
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
    <div class="cell name">
      <img
        v-if="hasThumb && !failed"
        :src="`/api/files/${item.id}/url?variant=thumb`"
        :alt="''"
        class="thumb"
        loading="lazy"
        decoding="async"
        @error="failed = true"
      />
      <img v-else :src="iconUrl" :alt="''" class="icon" aria-hidden="true" />
      <NEllipsis class="label">
        {{ item.name }}
      </NEllipsis>
    </div>
    <div class="cell type">
      <NText depth="3">
        {{ typeLabel }}
      </NText>
    </div>
    <div class="cell owner">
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
    <button
      type="button"
      class="kebab"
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
.row {
  -webkit-touch-callout: none;
  display: grid;
  grid-template-columns: minmax(260px, 1fr) 120px 150px 88px 160px 160px 36px;
  /* Matches .list-head — the two must stay in step or the header drifts. */
  min-width: 980px;
  align-items: center;
  gap: 12px;
  padding: 8px 12px;
  border-radius: 8px;
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
  border: 1px solid transparent;
  background: var(--n-color, #fff);
  transition:
    background-color 0.12s,
    border-color 0.12s;
}
.row:hover {
  background: rgba(128, 128, 128, 0.08);
}
.row:focus-visible {
  outline: 2px solid #3b82f6;
  outline-offset: -2px;
}
.row.selected {
  border-color: #3b82f6;
  background: rgba(59, 130, 246, 0.08);
}
.row.pending {
  opacity: 0.6;
}

.cell {
  min-width: 0;
  font-size: 13px;
}
/*
 * Pinned while the table scrolls sideways. Without this you end up looking at
 * columns of dates with no idea which file each row is — which is what the
 * horizontal scroll otherwise costs you.
 *
 * `inherit` picks up the row's own background, so hover and selected states
 * stay correct behind the pinned cell.
 */
.name {
  position: sticky;
  left: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 10px;
  padding-right: 8px;
  background: inherit;
}
.icon,
.thumb {
  width: 24px;
  height: 24px;
  flex: none;
}
.thumb {
  object-fit: cover;
  border-radius: 4px;
}
.size {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.owner {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.date {
  font-variant-numeric: tabular-nums;
}

/* Same reason as the cards: no right-click on touch. */
.kebab {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: none;
  color: inherit;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.12s ease;
}
.row:hover .kebab,
.row:focus-within .kebab,
.kebab:focus-visible {
  opacity: 1;
}
.kebab:hover {
  background: rgb(128 128 128 / 18%);
}
@media (hover: none) {
  .kebab {
    opacity: 1;
  }
}
</style>
