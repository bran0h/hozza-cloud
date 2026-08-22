<script setup lang="ts">
import { NEllipsis } from 'naive-ui'

defineProps<{ folder: { id: string, name: string }, selected?: boolean }>()
defineEmits<{ open: [], select: [MouseEvent] }>()
</script>

<template>
  <div
    class="card" :class="{ selected }"
    role="button" tabindex="0"
    @click="$emit('select', $event)"
    @dblclick="$emit('open')"
    @keydown.enter="$emit('open')"
  >
    <img src="/icons/filetypes/folder.svg" alt="" aria-hidden="true" class="icon">
    <NEllipsis :line-clamp="2" class="name">{{ folder.name }}</NEllipsis>
  </div>
</template>

<style scoped>
.card {
  display: flex; align-items: center; gap: 10px;
  padding: 12px 14px;
  border: 1px solid var(--n-border-color, rgba(128, 128, 128, .2));
  border-radius: 10px;
  cursor: pointer;
  transition: border-color .15s, transform .15s;
  min-width: 0;
}
.card:hover { border-color: rgba(59, 130, 246, .6); transform: translateY(-1px); }
.card:focus-visible { outline: 2px solid #3b82f6; outline-offset: 2px; }
.card.selected { border-color: #3b82f6; box-shadow: 0 0 0 1px #3b82f6 inset; }
.icon { width: 34px; height: 34px; flex: none; opacity: .9; }
.name { font-size: 13px; }
</style>
