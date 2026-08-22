<script setup lang="ts">
import { NEllipsis, NText } from 'naive-ui'
import { formatBytes } from '~/utils/format'

const props = defineProps<{
  folder: { id: string, name: string, size_bytes?: number, file_count?: number }
  selected?: boolean
}>()

// Recursive over the whole subtree, so it answers "how much is in here?" rather
// than "how much sits directly in this one folder?".
const summary = computed(() => {
  const n = props.folder.file_count ?? 0
  if (!n) return 'Empty'
  return `${n} file${n === 1 ? '' : 's'} · ${formatBytes(props.folder.size_bytes ?? 0)}`
})
defineEmits<{ open: [], select: [MouseEvent], contextmenu: [MouseEvent] }>()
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
    @contextmenu.prevent.stop="$emit('contextmenu', $event)"
  >
    <div class="thumb">
      <img
        src="/icons/filetypes/folder.svg"
        alt=""
        aria-hidden="true"
        class="icon"
      >
    </div>
    <div class="meta">
      <NEllipsis
        :line-clamp="2"
        class="name"
      >
        {{ folder.name }}
      </NEllipsis>
      <NText
        depth="3"
        class="size"
      >
        {{ summary }}
      </NText>
    </div>
  </div>
</template>

<style scoped>
/* Deliberately mirrors FileCard: same square media area, same meta strip, so a
   folder and a file read as the same kind of object in one grid. */
.card {
  user-select: none;
  -webkit-user-select: none;
  border: 1px solid var(--n-border-color, rgba(128, 128, 128, .2));
  border-radius: 10px;
  overflow: hidden;
  cursor: pointer;
  transition: border-color .15s, box-shadow .15s, transform .15s;
  background: var(--n-color);
  display: flex;
  flex-direction: column;
}
.card:hover { border-color: rgba(59, 130, 246, .6); transform: translateY(-1px); }
.card:focus-visible { outline: 2px solid #3b82f6; outline-offset: 2px; }
.card.selected { border-color: #3b82f6; box-shadow: 0 0 0 1px #3b82f6 inset; }

.thumb {
  aspect-ratio: 1;
  display: grid;
  place-items: center;
  background: rgba(128, 128, 128, .07);
}
.icon { width: 44%; max-width: 68px; opacity: .9; }

.meta { padding: 8px 10px 10px; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.name { font-size: 13px; line-height: 1.3; }
.size { font-size: 11px; }
</style>
