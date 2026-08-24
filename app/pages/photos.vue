<script setup lang="ts">
import { NButton, NEmpty, NText } from 'naive-ui'

useHead({ title: 'Photos' })

interface Photo {
  id: string
  name: string
  extension: string | null
  mime_type: string
  size_bytes: number
  duration_seconds: number | null
  preview_status: string
  at: string
  dated: boolean
}

const photos = ref<Photo[]>([])
const nextBefore = ref<string | null>(null)
const loading = ref(false)
const loadedOnce = ref(false)

async function load(more = false) {
  if (loading.value) return
  loading.value = true
  try {
    const res = await $fetch<{ photos: Photo[]; nextBefore: string | null }>('/api/photos', {
      query: more && nextBefore.value ? { before: nextBefore.value } : {},
    })
    photos.value = more ? [...photos.value, ...res.photos] : res.photos
    nextBefore.value = res.nextBefore
  } finally {
    loading.value = false
    loadedOnce.value = true
  }
}

onMounted(() => load())

/*
 * Grouped by month, in the order they arrived.
 *
 * The endpoint already sorts, so this only has to break the run into headings —
 * re-sorting here would be a second opinion about the order, and the two could
 * disagree once pagination is involved.
 */
const months = computed(() => {
  const out: Array<{ key: string; label: string; items: Photo[] }> = []
  for (const photo of photos.value) {
    const date = new Date(photo.at)
    const key = `${date.getFullYear()}-${date.getMonth()}`
    const label = date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
    const last = out[out.length - 1]
    if (last?.key === key) last.items.push(photo)
    else out.push({ key, label, items: [photo] })
  }
  return out
})

// The viewer steps through the whole roll, not just the month on screen.
const viewerIndex = ref<number | null>(null)

function open(id: string) {
  viewerIndex.value = photos.value.findIndex((p) => p.id === id)
}

function fileSrc(file: { id: string }, opts?: { download?: boolean }) {
  return `/api/files/${file.id}/url${opts?.download ? '?download=1' : ''}`
}

function seconds(total: number | null) {
  if (!total) return null
  const m = Math.floor(total / 60)
  const s = Math.round(total % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}
</script>

<template>
  <div>
    <header class="mb-5">
      <h1 class="m-0 text-lg font-semibold">Photos</h1>
      <NText depth="3" class="text-sm">
        Everything you have uploaded, by the day it was taken.
      </NText>
    </header>

    <div v-if="loading && !loadedOnce" class="flex flex-col gap-4">
      <div class="shimmer h-4 w-40 rounded" />
      <div class="photo-grid">
        <div v-for="i in 12" :key="i" class="shimmer aspect-square rounded-lg" />
      </div>
    </div>

    <NEmpty v-else-if="!photos.length" description="No pictures or videos yet" class="py-16" />

    <template v-else>
      <section v-for="month in months" :key="month.key" class="mb-8">
        <h2
          class="sticky top-0 z-1 mt-0 mb-2.5 py-1 text-xs tracking-[0.04em] uppercase opacity-60 backdrop-blur"
        >
          {{ month.label }}
        </h2>

        <div class="photo-grid">
          <button
            v-for="photo in month.items"
            :key="photo.id"
            type="button"
            class="tile"
            :title="`${photo.name}${photo.dated ? '' : ' — no date in the file, showing when it was uploaded'}`"
            @click="open(photo.id)"
          >
            <img
              v-if="photo.preview_status === 'ready'"
              :src="`/api/files/${photo.id}/url?variant=thumb`"
              :alt="photo.name"
              loading="lazy"
              decoding="async"
              class="size-full object-cover"
            />
            <span v-else class="grid size-full place-items-center">
              <BrowserFileTypeIcon src="/icons/filetypes/image.svg" class="size-8 opacity-50" />
            </span>

            <!-- A clip needs to be distinguishable from a still at a glance. -->
            <span v-if="photo.duration_seconds" class="badge">
              {{ seconds(photo.duration_seconds) }}
            </span>
          </button>
        </div>
      </section>

      <div v-if="nextBefore" class="flex justify-center py-4">
        <NButton size="small" :loading="loading" @click="load(true)"> Load older </NButton>
      </div>
    </template>

    <ViewerFileViewer v-model:index="viewerIndex" :files="photos as any[]" :src-for="fileSrc" />
  </div>
</template>

<style scoped>
/*
 * Denser than the file grid on purpose: a photograph is recognisable at a size
 * where a file name would not be readable, and the point of a timeline is how
 * much of it you can see at once.
 */
.photo-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
  gap: 6px;
}

.tile {
  position: relative;
  aspect-ratio: 1;
  padding: 0;
  overflow: hidden;
  background: rgb(128 128 128 / 10%);
  border: 0;
  border-radius: 8px;
  cursor: pointer;
}
.tile:hover img {
  transform: scale(1.04);
}
.tile img {
  transition: transform 0.18s ease;
}
.tile:focus-visible {
  outline: 2px solid var(--color-brand);
  outline-offset: 2px;
}

.badge {
  position: absolute;
  right: 4px;
  bottom: 4px;
  padding: 1px 5px;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  color: #fff;
  background: rgb(0 0 0 / 65%);
  border-radius: 4px;
}
</style>
