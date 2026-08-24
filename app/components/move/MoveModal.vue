<script setup lang="ts">
import { NButton, NModal, NSpin, NText } from 'naive-ui'

const props = defineProps<{
  /** What is being moved, so those folders can be kept out of the picker. */
  folderIds: string[]
  fileIds: string[]
  /** Where the items are now, so "already there" can be said up front. */
  currentFolderId: string | null
}>()

const show = defineModel<boolean>('show', { required: true })
export interface MoveResult {
  moved: number
  /** What was left behind, and why — the caller reports it. */
  skipped: Array<{ id: string; name?: string; reason: string }>
}

const emit = defineEmits<{ moved: [MoveResult] }>()

interface Listing {
  folder: { id: string; name: string; parentId: string | null }
  breadcrumbs: Array<{ id: string; name: string }>
  folders: Array<{ id: string; name: string }>
}

const at = ref<string>('root')
const listing = ref<Listing | null>(null)
const loading = ref(false)
const busy = ref(false)
const error = ref<string | null>(null)

/*
 * A folder being moved cannot be its own destination, and neither can anything
 * inside it. The client only knows the first of those, so it hides those rows
 * and lets the server refuse a descendant — it is the only one holding the tree.
 */
const moving = computed(() => new Set(props.folderIds))

const choices = computed(() =>
  (listing.value?.folders ?? []).filter((f) => !moving.value.has(f.id)),
)

const trail = computed(() => {
  const l = listing.value
  if (!l) return []
  const crumbs = (l.breadcrumbs ?? []).slice(1)
  return [
    { id: 'root', name: 'My Drive' },
    ...crumbs,
    ...(l.folder.parentId === null ? [] : [{ id: l.folder.id, name: l.folder.name }]),
  ]
})

const here = computed(() => listing.value?.folder.id ?? null)
const isCurrent = computed(() => here.value !== null && here.value === props.currentFolderId)

async function open(id: string) {
  loading.value = true
  error.value = null
  try {
    listing.value = await $fetch<Listing>(`/api/folders/${id}`)
    at.value = id
  } catch (e: any) {
    error.value = e?.data?.message ?? 'Could not open that folder'
  } finally {
    loading.value = false
  }
}

watch(show, (isOpen) => {
  if (!isOpen) return
  // Always from the top: the destination is usually somewhere else entirely,
  // and starting where they already are would mean navigating out first.
  listing.value = null
  void open('root')
})

async function moveHere() {
  if (!here.value) return
  busy.value = true
  error.value = null
  try {
    const res = await $fetch<MoveResult>('/api/items/move', {
      method: 'POST',
      body: {
        folderIds: props.folderIds,
        fileIds: props.fileIds,
        targetFolderId: here.value,
      },
    })
    show.value = false
    emit('moved', res)
  } catch (e: any) {
    error.value = e?.data?.message ?? 'Could not move'
  } finally {
    busy.value = false
  }
}

const count = computed(() => props.folderIds.length + props.fileIds.length)
</script>

<template>
  <NModal
    v-model:show="show"
    preset="card"
    style="max-width: 480px"
    :title="`Move ${count} ${count === 1 ? 'item' : 'items'}`"
  >
    <NSpin :show="loading">
      <!-- Where you are looking, and a way back up. -->
      <div class="mb-2 flex flex-wrap items-center gap-1 text-[13px]">
        <template v-for="(crumb, i) in trail" :key="crumb.id">
          <span v-if="i > 0" class="opacity-40">/</span>
          <button
            type="button"
            class="crumb"
            :disabled="i === trail.length - 1"
            @click="open(crumb.id)"
          >
            {{ crumb.name }}
          </button>
        </template>
      </div>

      <div class="border-line min-h-[220px] rounded-lg border p-1">
        <NText v-if="!choices.length" depth="3" class="block p-6 text-center text-xs">
          No subfolders here. Move into this folder, or go back up.
        </NText>

        <button v-for="f in choices" :key="f.id" type="button" class="row" @click="open(f.id)">
          <BrowserFileTypeIcon src="/icons/filetypes/folder.svg" class="size-5 flex-none" />
          <span class="min-w-0 flex-1 truncate text-left text-[13px]">{{ f.name }}</span>
          <span class="opacity-40">›</span>
        </button>
      </div>

      <NText v-if="error" type="error" class="mt-2 block text-xs">{{ error }}</NText>

      <div class="mt-3 flex items-center justify-between gap-3">
        <NText depth="3" class="min-w-0 truncate text-xs">
          {{ isCurrent ? 'They are already here' : `Into “${listing?.folder.name ?? '…'}”` }}
        </NText>
        <NButton
          type="primary"
          size="small"
          :disabled="!here || isCurrent"
          :loading="busy"
          @click="moveHere"
        >
          Move here
        </NButton>
      </div>
    </NSpin>
  </NModal>
</template>

<style scoped>
.row {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  font: inherit;
  color: inherit;
  background: none;
  border: 0;
  border-radius: 6px;
  cursor: pointer;
}
.row:hover {
  background: rgb(128 128 128 / 12%);
}
.crumb {
  padding: 2px 4px;
  font: inherit;
  color: inherit;
  background: none;
  border: 0;
  border-radius: 4px;
  cursor: pointer;
}
.crumb:hover:not(:disabled) {
  background: rgb(128 128 128 / 14%);
}
.crumb:disabled {
  font-weight: 600;
  cursor: default;
}
</style>
