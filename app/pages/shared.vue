<script setup lang="ts">
import { NButton, NEmpty, NText } from 'naive-ui'
import { formatBytes, formatDateTime } from '~/utils/format'

useHead({ title: 'Shared with me' })

/*
 * Its own page, not a corner of the drive.
 *
 * The dashboard's two tiles both used to open /drive, where a non-admin landed
 * on a virtual root that looked like an empty drive of their own. What is shared
 * with you is a different thing from what you own, and it reads better as one.
 */
const { data, pending, refresh } = await useFetch('/api/folders/root', {
  lazy: true,
  server: false,
})

const shared = computed(() => data.value?.sharedWithMe ?? [])
</script>

<template>
  <div>
    <header class="mb-5 flex items-end justify-between gap-4">
      <div>
        <h1 class="m-0 text-lg font-semibold">Shared with me</h1>
        <NText depth="3" class="text-sm">Folders other people have given you access to.</NText>
      </div>
      <NButton size="small" quaternary :loading="pending" @click="refresh()"> Refresh </NButton>
    </header>

    <div v-if="pending && !data" class="flex flex-col gap-1.5">
      <div v-for="i in 4" :key="i" class="shimmer h-12 rounded-lg" />
    </div>

    <NEmpty
      v-else-if="!shared.length"
      description="Nothing has been shared with you yet"
      class="py-16"
    />

    <div v-else class="flex flex-col gap-0.5">
      <button
        v-for="f in shared"
        :key="f.id"
        type="button"
        class="row"
        @click="navigateTo(`/drive/${f.id}`)"
      >
        <BrowserFileTypeIcon src="/icons/filetypes/folder.svg" class="size-7 flex-none" />

        <span class="flex min-w-0 flex-1 flex-col">
          <span class="truncate text-left text-[13px]">{{ f.name }}</span>
          <NText depth="3" class="text-xs">
            {{ f.owner?.full_name || f.owner?.email || 'shared with you' }}
          </NText>
        </span>

        <NText depth="3" class="hidden text-xs whitespace-nowrap tabular-nums sm:block">
          {{ formatBytes(f.size_bytes ?? 0) }}
        </NText>
        <NText depth="3" class="hidden text-xs whitespace-nowrap md:block">
          {{ formatDateTime(f.updated_at) }}
        </NText>
        <NText depth="3" class="text-xs whitespace-nowrap">
          {{ f.permission === 'upload' ? 'can add' : 'view only' }}
        </NText>
      </button>
    </div>
  </div>
</template>

<style scoped>
.row {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  font: inherit;
  color: inherit;
  background: none;
  border: 0;
  border-radius: 8px;
  cursor: pointer;
}
.row:hover {
  background: rgb(128 128 128 / 10%);
}
.row:focus-visible {
  outline: 2px solid var(--color-brand);
  outline-offset: -2px;
}
</style>
