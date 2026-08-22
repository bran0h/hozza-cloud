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
    class="card"
    :class="{ selected }"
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
      <img src="/icons/filetypes/folder.svg" alt="" aria-hidden="true" class="icon" />
    </div>
    <div class="meta">
      <NEllipsis :line-clamp="2" class="name">
        {{ folder.name }}
      </NEllipsis>
      <NText depth="3" class="size">
        {{ summary }}
      </NText>
    </div>
  </div>
</template>

<style scoped>
/* Deliberately mirrors FileCard: same square media area, same meta strip, so a
   folder and a file read as the same kind of object in one grid. */
.card {
  -webkit-touch-callout: none;
  position: relative;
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

.thumb {
  aspect-ratio: 1;
  display: grid;
  place-items: center;
  background: rgba(128, 128, 128, 0.07);
}
.icon {
  width: 44%;
  max-width: 68px;
  opacity: 0.9;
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
