<script setup lang="ts">
import { NButton, NText } from 'naive-ui'
import { viewerKindFor } from '~~/shared/constants'
import { formatBytes } from '~/utils/format'

interface ViewerFile {
  id: string
  name: string
  mime_type: string
  /** Used when the stored content type is an uninformative octet-stream. */
  extension?: string | null
  size_bytes?: string | number
}

const props = defineProps<{
  files: ViewerFile[]
  /** Index into `files`, or null when nothing is open. */
  index: number | null
  /** Where to fetch a file from — differs between the drive and a share link. */
  srcFor: (file: ViewerFile, opts?: { download?: boolean }) => string
}>()

const emit = defineEmits<{ 'update:index': [number | null] }>()

const current = computed(() => (props.index === null ? null : (props.files[props.index] ?? null)))
const kind = computed(() =>
  current.value ? viewerKindFor(current.value.mime_type, current.value.extension) : 'none',
)
const src = computed(() => (current.value ? props.srcFor(current.value) : ''))

/*
 * Container formats are a guess: a .mov holding H.264 plays in Chrome and
 * Safari and not in Firefox, and nothing tells us which until the element
 * tries. When it gives up, fall back to the download card rather than leaving a
 * black rectangle on screen.
 */
const undecodable = ref(false)
watch(
  () => props.index,
  () => {
    undecodable.value = false
  },
)

const effectiveKind = computed(() => (undecodable.value ? 'none' : kind.value))

const canPrev = computed(() => props.index !== null && props.index > 0)
const canNext = computed(() => props.index !== null && props.index < props.files.length - 1)

function close() {
  emit('update:index', null)
}
function step(by: number) {
  if (props.index === null) return
  const next = props.index + by
  if (next >= 0 && next < props.files.length) emit('update:index', next)
}

function download() {
  if (current.value) window.location.href = props.srcFor(current.value, { download: true })
}

function onKey(e: KeyboardEvent) {
  if (props.index === null) return
  if (e.key === 'Escape') close()
  else if (e.key === 'ArrowLeft') step(-1)
  else if (e.key === 'ArrowRight') step(1)
  else return
  e.preventDefault()
}

/*
 * The listener lives on window for the lifetime of the page rather than being
 * added and removed as the viewer opens: arrow keys are only acted on when
 * something is open, and a listener that attaches on open races the very
 * keypress that opened it.
 */
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

// A body-level scroll lock, so arrow keys and wheel do not move the page behind.
watch(
  () => props.index,
  (open) => {
    if (!import.meta.client) return
    document.body.style.overflow = open === null ? '' : 'hidden'
  },
)
onBeforeUnmount(() => {
  if (import.meta.client) document.body.style.overflow = ''
})
</script>

<template>
  <Teleport v-if="current" to="body">
    <!--
      A plain overlay rather than NModal: this is full-bleed media, and layout
      utilities on a naive-ui root lose to its own unlayered CSS (PLAN §8.4b).
    -->
    <div
      class="fixed inset-0 z-[2000] flex flex-col bg-black/85 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      :aria-label="current.name"
      @click.self="close"
    >
      <header class="flex items-center gap-3 px-4 py-3 text-white">
        <div class="min-w-0 flex-1">
          <p class="m-0 truncate text-sm" :title="current.name">{{ current.name }}</p>
          <p class="m-0 text-xs opacity-60">
            {{ formatBytes(current.size_bytes ?? 0) }}
            <template v-if="files.length > 1">
              · {{ (index ?? 0) + 1 }} of {{ files.length }}
            </template>
          </p>
        </div>

        <!--
          Plain buttons, not NButton: `class="text-white"` on a naive-ui root
          loses to its own unlayered `color` rule (PLAN §8.4b), so both controls
          rendered in naive-ui's grey and vanished against the dark backdrop.
          On our own element the utility simply applies.
        -->
        <button type="button" class="viewer-action" @click="download">Download</button>
        <button type="button" class="viewer-action" aria-label="Close" @click="close">✕</button>
      </header>

      <div class="relative flex min-h-0 flex-1 items-center justify-center p-4" @click.self="close">
        <button
          v-if="canPrev"
          type="button"
          class="absolute left-2 z-10 grid size-10 place-items-center rounded-full bg-white/10 text-lg text-white hover:bg-white/20"
          aria-label="Previous"
          @click.stop="step(-1)"
        >
          ‹
        </button>

        <img
          v-if="effectiveKind === 'image'"
          :src="src"
          :alt="current.name"
          class="max-h-full max-w-full object-contain"
          @error="undecodable = true"
        />

        <!-- `key` forces a fresh element per file: reusing one <video> keeps the
             previous source playing while the new one buffers. -->
        <video
          v-else-if="effectiveKind === 'video'"
          :key="current.id"
          :src="src"
          controls
          autoplay
          class="max-h-full max-w-full"
          @error="undecodable = true"
        />

        <audio
          v-else-if="effectiveKind === 'audio'"
          :key="current.id"
          :src="src"
          controls
          class="w-full max-w-[520px]"
          @error="undecodable = true"
        />

        <iframe
          v-else-if="effectiveKind === 'pdf' || effectiveKind === 'text'"
          :src="src"
          :title="current.name"
          class="h-full w-full rounded-lg bg-white"
        />

        <!-- `text-current` would inherit the overlay's white; this card sits on
             the themed surface, so it takes the themed text colour. -->
        <div
          v-else
          class="bg-surface max-w-[320px] rounded-xl p-6 text-center text-[color:var(--n-text-color,inherit)]"
          @click.stop
        >
          <NText depth="3" class="mb-3 block text-sm">
            {{
              undecodable
                ? 'This browser cannot play this file.'
                : 'This file cannot be shown in the browser.'
            }}
          </NText>
          <NButton type="primary" size="small" @click="download"> Download it </NButton>
        </div>

        <button
          v-if="canNext"
          type="button"
          class="absolute right-2 z-10 grid size-10 place-items-center rounded-full bg-white/10 text-lg text-white hover:bg-white/20"
          aria-label="Next"
          @click.stop="step(1)"
        >
          ›
        </button>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
/*
 * Kept as CSS rather than utilities because these two sit on a dark backdrop
 * that has nothing to do with the page theme — the colours are fixed on
 * purpose, not theme-aware.
 */
.viewer-action {
  flex: none;
  padding: 6px 12px;
  font: inherit;
  font-size: 13px;
  color: #fff;
  background: rgb(255 255 255 / 12%);
  border: 0;
  border-radius: 6px;
  cursor: pointer;
  transition: background-color 0.12s;
}
.viewer-action:hover {
  background: rgb(255 255 255 / 24%);
}
.viewer-action:focus-visible {
  outline: 2px solid #fff;
  outline-offset: 2px;
}
</style>
