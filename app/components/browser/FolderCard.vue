<script setup lang="ts">
import { NEllipsis, NText } from 'naive-ui'
import { folderColorHex } from '~~/shared/constants'
import { formatBytes } from '~/utils/format'

const props = defineProps<{
  folder: {
    id: string
    name: string
    size_bytes?: number
    file_count?: number
    share_links?: number
    share_people?: number
    /** A palette key, or null for the default grey. */
    color?: string | null
  }
  selected?: boolean
}>()

const accent = computed(() => folderColorHex(props.folder.color))

const links = computed(() => props.folder.share_links ?? 0)
const people = computed(() => props.folder.share_people ?? 0)
const isShared = computed(() => links.value + people.value > 0)

/** Says how it is shared, not merely that it is — the two differ in risk. */
const shareLabel = computed(() => {
  const parts: string[] = []
  if (links.value) parts.push(`${links.value} link${links.value === 1 ? '' : 's'}`)
  if (people.value) parts.push(`${people.value} ${people.value === 1 ? 'person' : 'people'}`)
  return `Shared with ${parts.join(' and ')}`
})

// Recursive over the whole subtree, so it answers "how much is in here?" rather
// than "how much sits directly in this one folder?".
const summary = computed(() => {
  const n = props.folder.file_count ?? 0
  if (!n) return 'Empty'
  return `${n} file${n === 1 ? '' : 's'} · ${formatBytes(props.folder.size_bytes ?? 0)}`
})
const emit = defineEmits<{
  open: []
  select: [MouseEvent]
  contextmenu: [MouseEvent]
  dragstart: [DragEvent]
  dragend: []
  /** Items dropped onto this folder, to be moved into it. */
  drop: [DragEvent]
  /** Files dropped from outside the browser, to be uploaded into it. */
  dropFiles: [DragEvent]
}>()

const drag = useItemDrag()

/** Highlighted only for a drag it could actually accept. */
const over = ref(false)
const accepts = computed(() => drag.canDropInto(props.folder.id))
/** Uploads are always into a folder; the page decides whether it is allowed. */
const acceptsFiles = computed(() => true)

function onDragOver(e: DragEvent) {
  /*
   * Two kinds of drag land here. An in-app one is a move; one carrying files
   * from the desktop is an upload into this folder rather than into the folder
   * being viewed, which is what dropping *on* something means everywhere else.
   */
  if (isFileDrag(e) && acceptsFiles.value) {
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    over.value = true
    return
  }
  if (!isInternalDrag(e) || !accepts.value) return
  // Without preventDefault the browser refuses the drop entirely.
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
    // Or the page's own handler treats it as a drop on the current folder.
    e.preventDefault()
    e.stopPropagation()
    emit('dropFiles', e)
    return
  }

  if (!isInternalDrag(e) || !accepts.value) return
  // Stop it reaching the page's upload handler, which would read the drag as
  // files from the desktop and upload them again.
  e.preventDefault()
  e.stopPropagation()
  emit('drop', e)
}

// Touch equivalent of the right-click menu.
const longPress = useLongPress((e) => emit('contextmenu', e))
</script>

<template>
  <div
    data-browser-item
    :title="folder.name"
    class="browser-card"
    :class="{ 'is-selected': selected, 'is-drop-target': over }"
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
    <!--
      A public link is the one worth spotting across a grid, so it gets the
      stronger colour; an invite is quieter.
    -->
    <span
      v-if="isShared"
      class="absolute top-1.5 left-1.5 z-1 grid size-6 place-items-center rounded-md shadow-sm"
      :class="links ? 'bg-brand text-white' : 'bg-surface text-current'"
      :title="shareLabel"
      :aria-label="shareLabel"
    >
      <svg
        v-if="links"
        viewBox="0 0 16 16"
        width="12"
        height="12"
        fill="currentColor"
        aria-hidden="true"
      >
        <path
          d="M6.6 9.4a2.5 2.5 0 0 0 3.5 0l2.4-2.4a2.5 2.5 0 0 0-3.5-3.5l-1 1 1 1 1-1a1.1 1.1 0 0 1 1.5 1.5L9.1 8.4a1.1 1.1 0 0 1-1.5 0z"
        />
        <path
          d="M9.4 6.6a2.5 2.5 0 0 0-3.5 0L3.5 9a2.5 2.5 0 0 0 3.5 3.5l1-1-1-1-1 1A1.1 1.1 0 0 1 4.5 10l2.4-2.4a1.1 1.1 0 0 1 1.5 0z"
        />
      </svg>
      <svg v-else viewBox="0 0 16 16" width="12" height="12" fill="currentColor" aria-hidden="true">
        <circle cx="6" cy="5" r="2.4" />
        <path d="M1.6 13c0-2.3 2-3.6 4.4-3.6s4.4 1.3 4.4 3.6z" />
        <circle cx="11.6" cy="5.6" r="1.9" opacity=".6" />
        <path d="M10.2 9.6c2 .2 4.2 1.3 4.2 3.4h-3.2c0-1.3-.4-2.4-1-3.4z" opacity=".6" />
      </svg>
    </span>

    <div class="browser-thumb">
      <!-- The icon is painted as a mask over `currentColor`, so an accent is
           one declaration rather than a second set of artwork. -->
      <BrowserFileTypeIcon
        src="/icons/filetypes/folder.svg"
        class="w-[44%] max-w-[68px] opacity-90"
        :style="accent ? { color: accent } : undefined"
      />
    </div>
    <div class="flex min-w-0 flex-col gap-0.5 px-2.5 pt-2 pb-2.5">
      <!--
        The clamp truncates at two lines; the full name lives in the card's
        `title`. NEllipsis has a tooltip of its own, but it appears only when it
        decides the text overflows — and only over the text itself, not the card
        someone is actually pointing at.
      -->
      <NEllipsis :line-clamp="2" class="text-[13px]/[1.3]">
        {{ folder.name }}
      </NEllipsis>
      <NText depth="3" class="text-[11px]">
        {{ summary }}
      </NText>
    </div>
  </div>
</template>
