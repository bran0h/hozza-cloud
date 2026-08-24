<script setup lang="ts">
import { NInput, NText } from 'naive-ui'
import { formatBytes } from '~/utils/format'

const { open, hide } = useSearchOverlay()
const { resolve: resolveIcon, load: loadIcons } = useIcons()

interface Hit {
  kind: 'folder' | 'file'
  id: string
  name: string
  in: string | null
  mime_type?: string
  extension?: string | null
  size_bytes?: string | number
}

/**
 * What to call the shortcut. Showing "⌘K" to a Windows user is worse than
 * showing nothing, since it is a key their keyboard does not have.
 */
const shortcutLabel = computed(() => {
  if (!import.meta.client) return ''
  return /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent) ? '⌘K' : 'Ctrl K'
})

const term = ref('')
const loading = ref(false)
const hits = ref<Hit[]>([])
const active = ref(0)
const truncated = ref(false)
const input = useTemplateRef<{ focus: () => void }>('input')

/** The query the results on screen belong to, so a late reply cannot overwrite. */
let latest = ''

async function run(q: string) {
  latest = q
  if (!q) {
    hits.value = []
    loading.value = false
    return
  }

  loading.value = true
  try {
    const res = await $fetch<{ folders: any[]; files: any[]; truncated: boolean }>('/api/search', {
      query: { q },
    })
    // A slower earlier request must not replace a newer answer.
    if (latest !== q) return
    hits.value = [
      ...res.folders.map((f) => ({ kind: 'folder' as const, ...f })),
      ...res.files.map((f) => ({ kind: 'file' as const, ...f })),
    ]
    truncated.value = res.truncated
    active.value = 0
  } catch {
    if (latest === q) hits.value = []
  } finally {
    if (latest === q) loading.value = false
  }
}

let debounce: ReturnType<typeof setTimeout> | null = null
watch(term, (value) => {
  if (debounce) clearTimeout(debounce)
  const q = value.trim()
  // Empty clears immediately; anything else waits for typing to settle.
  if (!q) return run('')
  debounce = setTimeout(() => run(q), 250)
})

watch(open, (isOpen) => {
  if (!isOpen) return
  void loadIcons()
  // The input only exists once the overlay has rendered.
  nextTick(() => input.value?.focus())
})

/*
 * Keep the highlighted row visible. Arrow keys that move a selection out of
 * sight look like arrow keys that do nothing.
 */
const list = useTemplateRef<HTMLElement>('list')
watch(active, () => {
  nextTick(() => {
    list.value?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  })
})

// ── opening a result ────────────────────────────────────────────────────────
const viewerIndex = ref<number | null>(null)
const fileHits = computed(() => hits.value.filter((h) => h.kind === 'file'))

function openHit(hit: Hit) {
  if (hit.kind === 'folder') {
    hide()
    navigateTo(`/drive/${hit.id}`)
    return
  }
  // Keep the overlay behind the viewer, so closing it returns to the results.
  viewerIndex.value = fileHits.value.findIndex((f) => f.id === hit.id)
}

function fileSrc(file: { id: string }, opts?: { download?: boolean }) {
  return `/api/files/${file.id}/url${opts?.download ? '?download=1' : ''}`
}

function close() {
  hide()
  term.value = ''
  hits.value = []
}

function onKeydown(e: KeyboardEvent) {
  /*
   * ⌘K on a Mac, Ctrl+K everywhere else — one condition covers both, since no
   * platform uses the other modifier for anything here.
   */
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    if (open.value) close()
    else open.value = true
    return
  }
  if (!open.value) return
  // While a file is open in the viewer, the keys belong to the viewer.
  if (viewerIndex.value !== null) return

  if (e.key === 'Escape') {
    e.preventDefault()
    close()
  } else if (e.key === 'ArrowDown') {
    e.preventDefault()
    active.value = Math.min(active.value + 1, hits.value.length - 1)
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    active.value = Math.max(active.value - 1, 0)
  } else if (e.key === 'Enter' && hits.value[active.value]) {
    e.preventDefault()
    openHit(hits.value[active.value]!)
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))

watch(open, (isOpen) => {
  if (import.meta.client) document.body.style.overflow = isOpen ? 'hidden' : ''
})
onBeforeUnmount(() => {
  if (import.meta.client) document.body.style.overflow = ''
})
</script>

<template>
  <Teleport v-if="open" to="body">
    <div
      class="fixed inset-0 z-[1500] flex justify-center bg-black/45 px-4 pt-[10vh] backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Search"
      @click.self="close"
    >
      <div class="bg-surface flex max-h-[70vh] w-full max-w-[560px] flex-col rounded-xl shadow-2xl">
        <div class="border-line border-b p-3">
          <NInput
            ref="input"
            v-model:value="term"
            placeholder="Search files and folders"
            clearable
            size="large"
          />
        </div>

        <div ref="list" class="min-h-0 flex-1 overflow-y-auto p-2" role="listbox">
          <div v-if="loading" class="flex flex-col gap-1.5 p-1">
            <div v-for="i in 4" :key="i" class="shimmer h-10 rounded-lg" />
          </div>

          <NText v-else-if="!term.trim()" depth="3" class="block p-4 text-center text-xs">
            Names only, across your own files and everything shared with you.
          </NText>

          <NText v-else-if="!hits.length" depth="3" class="block p-4 text-center text-xs">
            Nothing matches “{{ term.trim() }}”.
          </NText>

          <template v-else>
            <button
              v-for="(hit, i) in hits"
              :key="`${hit.kind}-${hit.id}`"
              type="button"
              role="option"
              :aria-selected="i === active"
              :data-active="i === active ? 'true' : undefined"
              class="hover:bg-line/50 flex w-full cursor-pointer items-center gap-3 rounded-lg border-0 bg-transparent px-2.5 py-2 text-left"
              :class="i === active ? 'bg-brand/20 ring-brand/40 ring-1' : ''"
              @click="openHit(hit)"
              @mouseenter="active = i"
            >
              <img
                :src="
                  hit.kind === 'folder'
                    ? '/icons/filetypes/folder.svg'
                    : resolveIcon(hit.mime_type ?? '', hit.extension ?? null)
                "
                alt=""
                aria-hidden="true"
                class="size-6 flex-none"
              />
              <span class="min-w-0 flex-1 truncate text-[13px]">{{ hit.name }}</span>
              <NText v-if="hit.in" depth="3" class="hidden text-xs whitespace-nowrap sm:block">
                in {{ hit.in }}
              </NText>
              <NText depth="3" class="text-xs whitespace-nowrap tabular-nums">
                {{ hit.kind === 'folder' ? 'Folder' : formatBytes(hit.size_bytes ?? 0) }}
              </NText>
            </button>

            <NText v-if="truncated" depth="3" class="block p-2 text-center text-[11px]">
              Showing the first page of matches — narrow the search to see more.
            </NText>
          </template>
        </div>

        <div class="border-line flex items-center justify-between gap-3 border-t px-3 py-2">
          <NText depth="3" class="text-[11px]">↑↓ to move · ↵ to open · esc to close</NText>
          <NText depth="3" class="text-[11px]">{{ shortcutLabel }}</NText>
        </div>
      </div>
    </div>

    <ViewerFileViewer v-model:index="viewerIndex" :files="fileHits as any[]" :src-for="fileSrc" />
  </Teleport>
</template>
