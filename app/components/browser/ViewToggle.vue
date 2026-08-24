<script setup lang="ts">
import { NButton, NButtonGroup } from 'naive-ui'

/**
 * Grid / list switch, shared by the drive and the share view.
 *
 * The preference itself lives in useDrivePrefs, so switching in one place is
 * remembered in the other — it is the same person looking at the same kind of
 * thing.
 */
const { view } = useDrivePrefs()
</script>

<template>
  <NButtonGroup size="small">
    <NButton
      :type="view === 'grid' ? 'primary' : 'default'"
      :ghost="view === 'grid'"
      aria-label="Grid view"
      @click="view = 'grid'"
    >
      <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">
        <rect x="1" y="1" width="6" height="6" rx="1.4" />
        <rect x="9" y="1" width="6" height="6" rx="1.4" />
        <rect x="1" y="9" width="6" height="6" rx="1.4" />
        <rect x="9" y="9" width="6" height="6" rx="1.4" />
      </svg>
    </NButton>
    <NButton
      :type="view === 'list' ? 'primary' : 'default'"
      :ghost="view === 'list'"
      aria-label="List view"
      @click="view = 'list'"
    >
      <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">
        <rect x="1" y="2" width="14" height="2" rx="1" />
        <rect x="1" y="7" width="14" height="2" rx="1" />
        <rect x="1" y="12" width="14" height="2" rx="1" />
      </svg>
    </NButton>
  </NButtonGroup>
</template>
