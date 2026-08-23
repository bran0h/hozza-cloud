<script setup lang="ts">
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
  <div class="skeleton" role="status" aria-live="polite" aria-busy="true">
    <span class="sr-only">Loading folder contents…</span>

    <div v-if="view === 'grid'" class="grid">
      <div v-for="i in count" :key="i" class="card">
        <div class="thumb shimmer" />
        <div class="meta">
          <div class="line shimmer" :style="{ width: `${55 + ((i * 13) % 35)}%` }" />
          <div class="line short shimmer" />
        </div>
      </div>
    </div>

    <div v-else class="rows">
      <div v-for="i in count" :key="i" class="row">
        <div class="icon shimmer" />
        <div class="line shimmer" :style="{ width: `${40 + ((i * 17) % 45)}%` }" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(var(--card-min, 168px), 1fr));
  gap: 14px;
}
@media (max-width: 700px) {
  .grid {
    --card-min: 132px;
    gap: 10px;
  }
}

.card {
  border: 1px solid var(--n-border-color, rgb(128 128 128 / 20%));
  border-radius: 10px;
  overflow: hidden;
}
.thumb {
  aspect-ratio: 1;
}
.meta {
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.rows {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
}
.icon {
  width: 24px;
  height: 24px;
  border-radius: 4px;
  flex: none;
}

.line {
  height: 10px;
  border-radius: 4px;
}
.line.short {
  width: 32%;
  height: 8px;
}

/*
 * A moving highlight rather than a pulse: it reads as "working" instead of
 * "broken", and unlike a spinner it shows the shape of what is arriving.
 */
.shimmer {
  background:
    linear-gradient(90deg, transparent 0%, rgb(128 128 128 / 12%) 50%, transparent 100%) 0 0 / 200%
      100%,
    rgb(128 128 128 / 10%);
  animation: sweep 1.3s ease-in-out infinite;
}
@keyframes sweep {
  to {
    background-position: -200% 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .shimmer {
    animation: none;
  }
}
</style>
