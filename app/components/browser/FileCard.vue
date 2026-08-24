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

const emit = defineEmits<{
  open: []
  select: [MouseEvent]
  contextmenu: [MouseEvent]
  dragstart: [DragEvent]
  dragend: []
}>()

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
    :title="file.name"
    class="browser-card"
    draggable="true"
    :class="{ 'is-selected': selected, 'opacity-60': isPending }"
    role="button"
    tabindex="0"
    @dragstart="emit('dragstart', $event)"
    @dragend="emit('dragend')"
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
      class="browser-kebab absolute top-1.5 right-1.5 bg-surface/85 shadow-sm hover:bg-surface"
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
    <div class="browser-thumb relative overflow-hidden">
      <!-- Fall back to the file-type icon if the preview 404s or was never made -->
      <img
        v-if="hasThumb && !failed"
        :src="thumbUrl"
        :alt="file.name"
        loading="lazy"
        decoding="async"
        class="block size-full object-cover"
        @error="failed = true"
      />
      <BrowserFileTypeIcon v-else :src="iconUrl" class="w-[44%] max-w-[68px] opacity-85" />
      <span
        v-if="duration"
        class="absolute right-1.5 bottom-1.5 rounded bg-black/70 px-[5px] py-[3px] text-[11px]/none text-white tabular-nums"
        >{{ duration }}</span
      >
      <span
        v-if="isPending"
        class="absolute bottom-1.5 left-1.5 rounded bg-black/70 px-[5px] py-[3px] text-[11px]/none text-white tabular-nums"
        >uploading…</span
      >
    </div>
    <div class="flex min-w-0 flex-col gap-0.5 px-2.5 pt-2 pb-2.5">
      <NEllipsis :line-clamp="2" class="text-[13px]/[1.3]">
        {{ file.name }}
      </NEllipsis>
      <NText depth="3" class="text-[11px]">
        {{ formatBytes(file.size_bytes) }}
      </NText>
    </div>
  </div>
</template>
