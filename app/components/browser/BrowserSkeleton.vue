<script setup lang="ts">
/*
 * The same column tracks as the grid it stands in for. Laid out differently,
 * the real content jumps into place when it arrives — which is the one thing a
 * skeleton exists to avoid.
 */
const { gridClass, gridStyle } = useDrivePrefs()

withDefaults(
  defineProps<{
    view?: 'grid' | 'list'
    /** Roughly a screenful; the exact number does not matter. */
    count?: number
  }>(),
  { view: 'grid', count: 8 },
)
</script>

<template>
  <div role="status" aria-live="polite" aria-busy="true">
    <span class="sr-only">Loading folder contents…</span>

    <div v-if="view === 'grid'" class="browser-grid" :class="gridClass" :style="gridStyle">
      <div v-for="i in count" :key="i" class="overflow-hidden rounded-[10px] border border-line">
        <div class="aspect-square shimmer" />
        <div class="flex flex-col gap-1.5 p-2.5">
          <div class="h-2.5 rounded shimmer" :style="{ width: `${55 + ((i * 13) % 35)}%` }" />
          <div class="h-2 w-1/3 rounded shimmer" />
        </div>
      </div>
    </div>

    <div v-else class="flex flex-col gap-0.5">
      <div v-for="i in count" :key="i" class="flex items-center gap-2.5 px-3 py-2.5">
        <div class="size-6 flex-none rounded shimmer" />
        <div class="h-2.5 rounded shimmer" :style="{ width: `${40 + ((i * 17) % 45)}%` }" />
      </div>
    </div>
  </div>
</template>
