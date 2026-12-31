<script setup lang="ts">
import { NSpin, NText } from 'naive-ui'

/** Walks the drive to pick a folder. The one being looked at is the choice. */
const props = withDefaults(
  defineProps<{
    /** Folder to open first. */
    start?: string
    /** Folders to keep out of the list. */
    exclude?: string[]
  }>(),
  { start: 'root', exclude: () => [] },
)

export interface PickedFolder {
  id: string
  name: string
}

/** The folder on screen, null until one has loaded. */
const picked = defineModel<PickedFolder | null>({ required: true })

interface Listing {
  folder: { id: string; name: string; parentId: string | null }
  breadcrumbs: Array<{ id: string; name: string }>
  folders: Array<{ id: string; name: string }>
}

const listing = ref<Listing | null>(null)
const loading = ref(false)
const error = ref<string | null>(null)

const choices = computed(() =>
  (listing.value?.folders ?? []).filter((f) => !props.exclude.includes(f.id)),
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

async function open(id: string) {
  loading.value = true
  error.value = null
  try {
    const l = await $fetch<Listing>(`/api/folders/${id}`)
    listing.value = l
    picked.value = {
      id: l.folder.id,
      name: l.folder.parentId === null ? 'My Drive' : l.folder.name,
    }
  } catch (e: any) {
    // The starting folder may be gone by now; the top of the drive is not.
    if (!listing.value && id !== 'root') return open('root')
    error.value = e?.data?.message ?? 'Could not open that folder'
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  picked.value = null
  void open(props.start)
})
</script>

<template>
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

    <div class="border-line h-[220px] overflow-y-auto rounded-lg border p-1">
      <NText v-if="!choices.length" depth="3" class="block p-6 text-center text-xs">
        No subfolders here. Use this folder, or go back up.
      </NText>

      <button v-for="f in choices" :key="f.id" type="button" class="row" @click="open(f.id)">
        <BrowserFileTypeIcon src="/icons/filetypes/folder.svg" class="size-5 flex-none" />
        <span class="min-w-0 flex-1 truncate text-left text-[13px]">{{ f.name }}</span>
        <span class="opacity-40">›</span>
      </button>
    </div>

    <NText v-if="error" type="error" class="mt-2 block text-xs">{{ error }}</NText>
  </NSpin>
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
