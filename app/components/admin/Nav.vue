<script setup lang="ts">
import { NTabPane, NTabs } from 'naive-ui'

const route = useRoute()

const TABS = [
  { key: '/admin', label: 'Users' },
  { key: '/admin/settings', label: 'Settings' },
  { key: '/admin/icons', label: 'File icons' },
  { key: '/admin/audit', label: 'Audit log' },
]

// Longest match, so /admin/settings does not also light up /admin.
const current = computed(
  () =>
    [...TABS].sort((a, b) => b.key.length - a.key.length).find((t) => route.path.startsWith(t.key))
      ?.key ?? '/admin',
)
</script>

<template>
  <div class="mb-5">
    <h1 class="m-0 mb-1 text-lg font-semibold">Admin</h1>
    <NTabs :value="current" type="line" @update:value="(k: string) => navigateTo(k)">
      <NTabPane v-for="t in TABS" :key="t.key" :name="t.key" :tab="t.label" />
    </NTabs>
  </div>
</template>
