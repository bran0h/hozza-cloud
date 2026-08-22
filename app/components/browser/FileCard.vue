<script setup lang="ts">
import { NEllipsis, NText } from 'naive-ui'
import { formatBytes, formatDuration } from '~/utils/format'

const props = defineProps<{
  file: {
    id: string
    name: string
    extension: string | null
    mime_type: string
    size_bytes: string | number
    status: string
    preview_status: string
    duration_seconds: number | null
  }
  selected?: boolean
  /** Share pages fetch previews through /api/share/:token/... instead. */
  thumbSrc?: string
}>()

const emit = defineEmits<{ open: []; select: [MouseEvent]; contextmenu: [MouseEvent] }>()

const { resolve } = useIcons()

const hasThumb = computed(() => props.file.preview_status === 'ready')
const thumbUrl = computed(() => props.thumbSrc ?? `/api/files/${props.file.id}/url?variant=thumb`)
const iconUrl = computed(() => resolve(props.file.mime_type, props.file.extension))
const duration = computed(() => formatDuration(props.file.duration_seconds))
const isPending = computed(() => props.file.status === 'pending')
const failed = ref(false)

// Touch equivalent of the right-click menu.
const longPress = useLongPress((e) => emit('contextmenu', e))
</script>

<template>
  <div
    data-browser-item
    class="card"
    :class="{ selected, pending: isPending }"
    role="button"
    tabindex="0"
    @click="$emit('select', $event)"
    @dblclick="$emit('open')"
    @contextmenu.prevent.stop="emit('contextmenu', $event)"
    @touchstart.passive="longPress.onTouchstart"
    @touchmove.passive="longPress.onTouchmove"
    @touchend="longPress.onTouchend"
    @touchcancel="longPress.onTouchcancel"
    @click.capture="longPress.onClickCapture"
    @keydown.enter="$emit('open')"
  >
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
    <div class="thumb">
      <!-- Fall back to the file-type icon if the preview 404s or was never made -->
      <img
        v-if="hasThumb && !failed"
        :src="thumbUrl"
        :alt="file.name"
        loading="lazy"
        decoding="async"
        class="preview"
        @error="failed = true"
      />
      <img v-else :src="iconUrl" :alt="''" class="icon" aria-hidden="true" />
      <span v-if="duration" class="badge">{{ duration }}</span>
      <span v-if="isPending" class="badge pending-badge">uploading…</span>
    </div>
    <div class="meta">
      <NEllipsis :line-clamp="2" class="name">
        {{ file.name }}
      </NEllipsis>
      <NText depth="3" class="size">
        {{ formatBytes(file.size_bytes) }}
      </NText>
    </div>
  </div>
</template>

<style scoped>
.card {
  -webkit-touch-callout: none;
  position: relative;
  /* These are click and double-click targets; without this, opening a file
     smears a text selection across the grid. */
  user-select: none;
  -webkit-user-select: none;
  border: 1px solid var(--n-border-color, rgba(128, 128, 128, 0.2));
  border-radius: 10px;
  overflow: hidden;
  cursor: pointer;
  transition:
    border-color 0.15s,
    box-shadow 0.15s,
    transform 0.15s;
  background: var(--n-color);
  display: flex;
  flex-direction: column;
}
.card:hover {
  border-color: rgba(59, 130, 246, 0.6);
  transform: translateY(-1px);
}
.card:focus-visible {
  outline: 2px solid #3b82f6;
  outline-offset: 2px;
}
.card.selected {
  border-color: #3b82f6;
  box-shadow: 0 0 0 1px #3b82f6 inset;
}
.card.pending {
  opacity: 0.6;
}

.thumb {
  position: relative;
  aspect-ratio: 1;
  display: grid;
  place-items: center;
  background: rgba(128, 128, 128, 0.07);
  overflow: hidden;
}
.preview {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.icon {
  width: 44%;
  max-width: 68px;
  opacity: 0.85;
}

.badge {
  position: absolute;
  right: 6px;
  bottom: 6px;
  background: rgba(0, 0, 0, 0.72);
  color: #fff;
  font-size: 11px;
  line-height: 1;
  padding: 3px 5px;
  border-radius: 4px;
  font-variant-numeric: tabular-nums;
}
.pending-badge {
  left: 6px;
  right: auto;
}

.meta {
  padding: 8px 10px 10px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.name {
  font-size: 13px;
  line-height: 1.3;
}
.size {
  font-size: 11px;
}

/*
 * Touch devices have no right-click, so the context menu needs a real control.
 * Always visible on touch (no hover to reveal it), hover-revealed on pointer
 * devices so it does not clutter a dense grid.
 */
.kebab {
  position: absolute;
  top: 6px;
  right: 6px;
  z-index: 2;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  cursor: pointer;
  color: inherit;
  background: color-mix(in srgb, var(--n-color, #fff) 82%, transparent);
  box-shadow: 0 1px 3px rgb(0 0 0 / 18%);
  opacity: 0;
  transition: opacity 0.12s ease;
}
.card:hover .kebab,
.card:focus-within .kebab,
.kebab:focus-visible {
  opacity: 1;
}
.kebab:hover {
  background: color-mix(in srgb, var(--n-color, #fff) 96%, transparent);
}
@media (hover: none) {
  .kebab {
    opacity: 1;
  }
}
</style>
