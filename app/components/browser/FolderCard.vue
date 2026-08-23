<script setup lang="ts">
import { NEllipsis, NText } from 'naive-ui'
import { formatBytes } from '~/utils/format'

const props = defineProps<{
  folder: { id: string; name: string; size_bytes?: number; file_count?: number }
  selected?: boolean
}>()

// Recursive over the whole subtree, so it answers "how much is in here?" rather
// than "how much sits directly in this one folder?".
const summary = computed(() => {
  const n = props.folder.file_count ?? 0
  if (!n) return 'Empty'
  return `${n} file${n === 1 ? '' : 's'} · ${formatBytes(props.folder.size_bytes ?? 0)}`
})
const emit = defineEmits<{ open: []; select: [MouseEvent]; contextmenu: [MouseEvent] }>()

// Touch equivalent of the right-click menu.
const longPress = useLongPress((e) => emit('contextmenu', e))
</script>

<template>
  <div
    data-browser-item
    class="browser-card"
    :class="{ 'is-selected': selected }"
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
    <div class="browser-thumb">
      <img
        src="/icons/filetypes/folder.svg"
        alt=""
        aria-hidden="true"
        class="w-[44%] max-w-[68px] opacity-90"
      />
    </div>
    <div class="flex min-w-0 flex-col gap-0.5 px-2.5 pt-2 pb-2.5">
      <NEllipsis :line-clamp="2" class="text-[13px]/[1.3]">
        {{ folder.name }}
      </NEllipsis>
      <NText depth="3" class="text-[11px]">
        {{ summary }}
      </NText>
    </div>
  </div>
</template>
