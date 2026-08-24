<script setup lang="ts">
import { NButton, NEmpty, NText, useDialog, useMessage } from 'naive-ui'
import { formatBytes, formatDateTime } from '~/utils/format'

useHead({ title: 'Duplicates' })

const message = useMessage()
const dialog = useDialog()
const { resolve: resolveIcon, load: loadIcons } = useIcons()

interface Copy {
  id: string
  name: string
  extension: string | null
  mime_type: string
  size_bytes: number
  in: string | null
  created_at: string
}

interface Group {
  checksum: string
  sizeBytes: number
  reclaimableBytes: number
  copies: Copy[]
}

const { data, pending, refresh } = await useFetch<{
  groups: Group[]
  reclaimableBytes: number
}>('/api/duplicates', { lazy: true, server: false })

onMounted(() => {
  void loadIcons()
})

const busy = ref(false)

/**
 * Trashes every copy but the oldest.
 *
 * The oldest is kept deliberately: it is the one other things are most likely to
 * point at, and "keep the original" is what people mean. Nothing is deleted
 * outright — it goes to the trash, so a wrong guess is recoverable.
 */
function keepOldest(group: Group) {
  const [keep, ...rest] = [...group.copies].sort(
    (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
  )
  if (!keep || !rest.length) return

  const d = dialog.warning({
    title: `Keep one copy of “${keep.name}”?`,
    content: `${rest.length} other cop${rest.length === 1 ? 'y' : 'ies'} will be moved to the trash, freeing ${formatBytes(group.reclaimableBytes)}. The oldest copy stays.`,
    positiveText: 'Move the rest to trash',
    negativeText: 'Cancel',
    onPositiveClick: async () => {
      busy.value = true
      d.loading = true
      try {
        await $fetch('/api/items/delete', {
          method: 'POST',
          body: { folderIds: [], fileIds: rest.map((f) => f.id) },
        })
        await refresh()
        message.success(`Freed ${formatBytes(group.reclaimableBytes)}`)
      } catch (e: any) {
        message.error(e?.data?.message ?? 'Could not remove the copies')
      } finally {
        busy.value = false
        d.loading = false
      }
    },
  })
}
</script>

<template>
  <div>
    <header class="mb-5">
      <h1 class="m-0 text-lg font-semibold">Duplicates</h1>
      <NText depth="3" class="text-sm">
        Files whose contents are byte-for-byte identical, wherever they sit.
      </NText>
    </header>

    <div v-if="pending && !data" class="flex flex-col gap-1.5">
      <div v-for="i in 4" :key="i" class="shimmer h-16 rounded-lg" />
    </div>

    <NEmpty
      v-else-if="!data?.groups.length"
      description="No duplicates — every file you have is unique"
      class="py-16"
    />

    <template v-else>
      <NText depth="3" class="mb-4 block text-xs">
        {{ data.groups.length }} set{{ data.groups.length === 1 ? '' : 's' }} of copies ·
        {{ formatBytes(data.reclaimableBytes) }} could be freed
      </NText>

      <div class="flex flex-col gap-3">
        <section v-for="group in data.groups" :key="group.checksum" class="group">
          <div class="mb-2 flex flex-wrap items-center justify-between gap-3">
            <div class="flex min-w-0 items-center gap-2.5">
              <BrowserFileTypeIcon
                :src="resolveIcon(group.copies[0]!.mime_type, group.copies[0]!.extension)"
                class="size-6 flex-none"
              />
              <span class="truncate text-[13px] font-medium">{{ group.copies[0]!.name }}</span>
              <NText depth="3" class="text-xs whitespace-nowrap">
                {{ group.copies.length }} copies · {{ formatBytes(group.sizeBytes) }} each
              </NText>
            </div>

            <NButton size="tiny" :disabled="busy" @click="keepOldest(group)">
              Keep the oldest, trash {{ group.copies.length - 1 }}
            </NButton>
          </div>

          <ul class="m-0 flex list-none flex-col gap-1 p-0">
            <li
              v-for="copy in group.copies"
              :key="copy.id"
              class="flex items-center gap-3 px-1 text-xs"
            >
              <span class="min-w-0 flex-1 truncate opacity-80">{{ copy.name }}</span>
              <NText depth="3" class="whitespace-nowrap">in {{ copy.in ?? 'a folder' }}</NText>
              <NText depth="3" class="hidden whitespace-nowrap sm:block">
                {{ formatDateTime(copy.created_at) }}
              </NText>
            </li>
          </ul>
        </section>
      </div>
    </template>
  </div>
</template>

<style scoped>
.group {
  padding: 12px 14px;
  border: 1px solid var(--color-line);
  border-radius: 10px;
}
</style>
