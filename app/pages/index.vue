<script setup lang="ts">
import { NButton, NEmpty, NText } from 'naive-ui'
import { formatBytes, formatDateTime } from '~/utils/format'

useHead({ title: 'Home' })

const { resolve: resolveIcon, load: loadIcons } = useIcons()
const user = useSupabaseUser()

const { data, pending } = await useFetch('/api/dashboard', { lazy: true, server: false })

onMounted(() => {
  void loadIcons()
})

const firstName = computed(() => {
  const email = user.value?.email ?? ''
  const local = email.split('@')[0] ?? ''
  // "branko.hozza" → "Branko". A guess, but a friendlier one than the address.
  const first = local.split(/[._-]/)[0] ?? ''
  return first ? first.charAt(0).toUpperCase() + first.slice(1) : ''
})

const storage = computed(() => data.value?.storage)
const percent = computed(() => {
  const s = storage.value
  if (!s?.quotaBytes) return 0
  return Math.min(100, (s.usedBytes / s.quotaBytes) * 100)
})

const recent = computed(() => data.value?.recent ?? [])
const shared = computed(() => data.value?.sharedWithMe ?? [])

// The viewer needs a list to step through; recent files are that list here.
const viewerIndex = ref<number | null>(null)

function openFile(id: string) {
  viewerIndex.value = recent.value.findIndex((f: any) => f.id === id)
}

function fileSrc(file: { id: string }, opts?: { download?: boolean }) {
  return `/api/files/${file.id}/url${opts?.download ? '?download=1' : ''}`
}
</script>

<template>
  <div>
    <header class="mb-6">
      <h1 class="m-0 text-xl font-semibold">
        {{ firstName ? `Hello, ${firstName}` : 'Hello' }}
      </h1>
      <NText depth="3" class="text-sm">
        {{
          data?.driveRootId
            ? 'Your drive, what changed recently, and what others have shared with you.'
            : 'What has been shared with you.'
        }}
      </NText>
    </header>

    <div v-if="pending && !data" class="flex flex-col gap-4">
      <div class="shimmer h-24 rounded-xl" />
      <div class="shimmer h-40 rounded-xl" />
    </div>

    <template v-else>
      <!-- ── the three things worth knowing at a glance ─────────────────── -->
      <section class="mb-8 grid gap-3 sm:grid-cols-3">
        <button v-if="data?.driveRootId" type="button" class="tile" @click="navigateTo('/drive')">
          <span class="tile-label">My Drive</span>
          <span class="tile-value">{{ formatBytes(storage?.usedBytes ?? 0) }}</span>
          <span v-if="storage?.quotaBytes" class="tile-meta">
            of {{ formatBytes(storage.quotaBytes) }} used
          </span>
          <!-- The same meter as the header, at a size worth reading. -->
          <span class="tile-bar" aria-hidden="true">
            <span class="tile-bar-fill" :style="{ width: `${percent}%` }" />
          </span>
        </button>

        <!-- Its own page: what is shared with you is a different thing from
             what you own, and both tiles opening /drive said otherwise. -->
        <button type="button" class="tile" @click="navigateTo('/shared')">
          <span class="tile-label">Shared with me</span>
          <span class="tile-value">{{ shared.length }}</span>
          <span class="tile-meta">
            {{ shared.length === 1 ? 'folder' : 'folders' }}
          </span>
        </button>

        <button type="button" class="tile" @click="navigateTo('/duplicates')">
          <span class="tile-label">Duplicates</span>
          <span class="tile-value">{{ data?.duplicateSets ?? 0 }}</span>
          <span class="tile-meta">
            {{ (data?.duplicateSets ?? 0) === 1 ? 'set of copies' : 'sets of copies' }}
          </span>
        </button>

        <button type="button" class="tile" @click="navigateTo('/trash')">
          <span class="tile-label">Trash</span>
          <span class="tile-value">{{ data?.trashCount ?? 0 }}</span>
          <span class="tile-meta">
            {{ (data?.trashCount ?? 0) === 1 ? 'item' : 'items' }}, deleted within 30 days
          </span>
        </button>
      </section>

      <!-- ── shared with me ─────────────────────────────────────────────── -->
      <section v-if="shared.length" class="mb-8">
        <h2 class="mt-0 mb-2.5 text-xs tracking-[0.04em] uppercase opacity-55">Shared with you</h2>
        <div class="flex flex-col gap-0.5">
          <button
            v-for="f in shared"
            :key="f.id"
            type="button"
            class="row"
            @click="navigateTo(`/drive/${f.id}`)"
          >
            <BrowserFileTypeIcon src="/icons/filetypes/folder.svg" class="size-6 flex-none" />
            <span class="min-w-0 flex-1 truncate text-left text-[13px]">{{ f.name }}</span>
            <NText depth="3" class="hidden text-xs whitespace-nowrap sm:block">
              {{ f.owner?.full_name || f.owner?.email || 'shared' }}
            </NText>
            <NText depth="3" class="text-xs whitespace-nowrap">
              {{ f.permission === 'upload' ? 'can add' : 'view only' }}
            </NText>
          </button>
        </div>
      </section>

      <!-- ── recent ─────────────────────────────────────────────────────── -->
      <section>
        <h2 class="mt-0 mb-2.5 text-xs tracking-[0.04em] uppercase opacity-55">Recent files</h2>

        <NEmpty
          v-if="!recent.length"
          description="Nothing here yet — files you add will show up here"
          class="py-10"
        >
          <template v-if="data?.driveRootId" #extra>
            <NButton size="small" @click="navigateTo('/drive')"> Open my drive </NButton>
          </template>
        </NEmpty>

        <div v-else class="flex flex-col gap-0.5">
          <button v-for="f in recent" :key="f.id" type="button" class="row" @click="openFile(f.id)">
            <img
              v-if="f.preview_status === 'ready'"
              :src="`/api/files/${f.id}/url?variant=thumb`"
              alt=""
              aria-hidden="true"
              class="size-6 flex-none rounded object-cover"
              loading="lazy"
            />
            <BrowserFileTypeIcon
              v-else
              :src="resolveIcon(f.mime_type, f.extension)"
              class="size-6 flex-none"
            />
            <span class="min-w-0 flex-1 truncate text-left text-[13px]">{{ f.name }}</span>
            <NText v-if="f.in" depth="3" class="hidden text-xs whitespace-nowrap sm:block">
              in {{ f.in }}
            </NText>
            <NText depth="3" class="text-xs whitespace-nowrap tabular-nums">
              {{ formatBytes(f.size_bytes ?? 0) }}
            </NText>
            <NText depth="3" class="hidden text-xs whitespace-nowrap md:block">
              {{ formatDateTime(f.updated_at) }}
            </NText>
          </button>
        </div>
      </section>
    </template>

    <ViewerFileViewer v-model:index="viewerIndex" :files="recent as any[]" :src-for="fileSrc" />
  </div>
</template>

<style scoped>
/*
 * Plain buttons rather than NCard: these are clickable surfaces, and layout on
 * a naive-ui root loses to its own unlayered CSS (PLAN §8.4b).
 */
.tile {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 14px 16px;
  font: inherit;
  color: inherit;
  text-align: left;
  background: none;
  border: 1px solid var(--color-line);
  border-radius: 12px;
  cursor: pointer;
  transition:
    border-color 0.12s,
    background-color 0.12s;
}
.tile:hover {
  background: rgb(128 128 128 / 6%);
  border-color: var(--color-brand);
}
.tile:focus-visible {
  outline: 2px solid var(--color-brand);
  outline-offset: 2px;
}
.tile-label {
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  opacity: 0.55;
}
.tile-value {
  font-size: 20px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.tile-meta {
  font-size: 12px;
  opacity: 0.6;
}
.tile-bar {
  display: block;
  height: 4px;
  margin-top: 8px;
  overflow: hidden;
  background: rgb(128 128 128 / 22%);
  border-radius: 2px;
}
.tile-bar-fill {
  display: block;
  height: 100%;
  background: var(--color-brand);
  border-radius: 2px;
}

.row {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 12px;
  padding: 9px 12px;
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
