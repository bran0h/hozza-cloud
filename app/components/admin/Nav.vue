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
    <!--
      The label goes in the #tab slot, not the `tab` prop.

      NTabs builds its nav by reading each pane's *vnode props*, and under a
      v-for that prop does not survive: every tab rendered with an empty label,
      so the admin sections looked missing entirely. The slot is read from the
      pane's children instead, which does survive.
    -->
    <NTabs :value="current" type="line" @update:value="(k: string) => navigateTo(k)">
      <NTabPane v-for="t in TABS" :key="t.key" :name="t.key">
        <template #tab>{{ t.label }}</template>
      </NTabPane>
    </NTabs>
  </div>
</template>
