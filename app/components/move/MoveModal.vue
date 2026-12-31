<script setup lang="ts">
import { NButton, NModal, NText } from 'naive-ui'
import FolderBrowser from '~/components/move/FolderBrowser.vue'
import type { PickedFolder } from '~/components/move/FolderBrowser.vue'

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

const folder = ref<PickedFolder | null>(null)
const busy = ref(false)
const error = ref<string | null>(null)

const here = computed(() => folder.value?.id ?? null)
const isCurrent = computed(() => here.value !== null && here.value === props.currentFolderId)

watch(show, (isOpen) => {
  if (isOpen) error.value = null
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
    <!--
      A folder being moved cannot be its own destination, and neither can anything
      inside it. The client only knows the first of those, so it hides those rows
      and lets the server refuse a descendant — it is the only one holding the tree.
    -->
    <FolderBrowser v-model="folder" :exclude="folderIds" />

    <NText v-if="error" type="error" class="mt-2 block text-xs">{{ error }}</NText>

    <div class="mt-3 flex items-center justify-between gap-3">
      <NText depth="3" class="min-w-0 truncate text-xs">
        {{ isCurrent ? 'They are already here' : `Into “${folder?.name ?? '…'}”` }}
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
  </NModal>
</template>
