<script setup lang="ts">
import { windowCommand } from '~/utils/desktop'

/**
 * Title bar of the desktop app: buttons, and a strip to drag the window by.
 *
 * Rendered once above every page, so none of them can leave a window that will
 * not close. On pages with the app header, the header is draggable as well.
 */
const kind = useFramelessWindow()

async function toggleFullscreen() {
  const on = await windowCommand<boolean>('is_fullscreen')
  await windowCommand('set_fullscreen', { value: !on })
}

const BUTTONS = [
  {
    label: 'Close',
    hover: '#ff5f57',
    path: 'M4 4l6 6M10 4l-6 6',
    run: () => windowCommand('close'),
  },
  { label: 'Minimize', hover: '#febc2e', path: 'M3.5 7h7', run: () => windowCommand('minimize') },
  { label: 'Full screen', hover: '#28c840', path: 'M7 3.5v7M3.5 7h7', run: toggleFullscreen },
]
// The uploader has a fixed size and hides under its icon; closing is all it needs.
const buttons = computed(() => (kind.value === 'tray' ? BUTTONS.slice(0, 1) : BUTTONS))
</script>

<template>
  <template v-if="kind">
    <!-- In the main window it ends where the header's buttons begin. -->
    <div
      data-tauri-drag-region
      class="fixed inset-x-0 top-0 z-[6000]"
      :class="kind === 'tray' ? 'h-8' : 'h-3.5'"
    />
    <div
      class="group fixed z-[6001] flex gap-2"
      :class="kind === 'tray' ? 'top-[9px] left-3' : 'top-[21px] left-5'"
    >
      <button
        v-for="b in buttons"
        :key="b.label"
        type="button"
        class="window-button"
        :style="{ '--hover': b.hover }"
        :aria-label="b.label"
        :title="b.label"
        @click="b.run()"
      >
        <svg viewBox="0 0 14 14" class="opacity-0 group-hover:opacity-100" aria-hidden="true">
          <path :d="b.path" stroke="rgb(0 0 0 / 60%)" stroke-width="1.4" stroke-linecap="round" />
        </svg>
      </button>
    </div>
  </template>
</template>

<style scoped>
.window-button {
  width: 14px;
  height: 14px;
  padding: 0;
  background: rgb(128 128 128 / 40%);
  border: 0;
  border-radius: 50%;
  cursor: default;
  transition: background-color 0.15s ease;
}
.group:hover .window-button,
.window-button:focus-visible {
  background: var(--hover);
}
.window-button:active {
  filter: brightness(0.85);
}
.window-button svg {
  display: block;
}
</style>
