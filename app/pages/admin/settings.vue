<script setup lang="ts">
import { NButton, NInputNumber, NSelect, NText, useMessage } from 'naive-ui'
import { formatBytes } from '~/utils/format'

definePageMeta({ middleware: 'admin' })
useHead({ title: 'Settings · Admin' })

const message = useMessage()

interface Setting {
  key: string
  value: unknown
  default: unknown
  overridden: boolean
  updated_at: string | null
}

const { data, pending, refresh } = await useFetch<{ settings: Setting[] }>('/api/admin/settings', {
  lazy: true,
  server: false,
})

/** What each key means, in the terms an operator thinks in. */
const META: Record<string, { label: string; help: string; unit: 'bytes' | 'days' | 'choice' }> = {
  max_upload_bytes: {
    label: 'Largest single file',
    help: 'Rejected before anything is uploaded.',
    unit: 'bytes',
  },
  multipart_threshold_bytes: {
    label: 'Multipart threshold',
    help: 'Files above this size upload in parts.',
    unit: 'bytes',
  },
  default_quota_bytes: {
    label: 'Default quota for new accounts',
    help: 'Existing accounts keep the quota they already have.',
    unit: 'bytes',
  },
  trash_retention_days: {
    label: 'Trash retention',
    help: 'Deleted files are purged from storage after this long.',
    unit: 'days',
  },
  signup_mode: {
    label: 'Who can sign up',
    help: 'Invite-only means seeded admins and people a folder was shared with.',
    unit: 'choice',
  },
}

const MIB = 1024 ** 2
const draft = ref<Record<string, number | string>>({})
const saving = ref<string | null>(null)

watch(
  () => data.value?.settings,
  (rows) => {
    for (const row of rows ?? []) {
      if (draft.value[row.key] !== undefined) continue
      draft.value[row.key] =
        META[row.key]?.unit === 'bytes'
          ? Math.round((Number(row.value) / MIB) * 100) / 100
          : (row.value as number | string)
    }
  },
  { immediate: true },
)

function changed(row: Setting) {
  const d = draft.value[row.key]
  if (d === undefined) return false
  const current =
    META[row.key]?.unit === 'bytes' ? Math.round((Number(row.value) / MIB) * 100) / 100 : row.value
  return d !== current
}

async function save(row: Setting) {
  const raw = draft.value[row.key]
  const value = META[row.key]?.unit === 'bytes' ? Math.round(Number(raw) * MIB) : raw

  saving.value = row.key
  try {
    await $fetch('/api/admin/settings', { method: 'PATCH', body: { key: row.key, value } })
    await refresh()
    message.success(`${META[row.key]?.label ?? row.key} saved`)
  } catch (e: any) {
    message.error(e?.data?.message ?? 'Could not save')
  } finally {
    saving.value = null
  }
}
</script>

<template>
  <div>
    <AdminNav />

    <div v-if="pending && !data" class="shimmer h-40 rounded-lg" />

    <ul v-else class="m-0 flex max-w-[680px] list-none flex-col gap-5 p-0">
      <li v-for="row in data?.settings ?? []" :key="row.key" class="flex flex-col gap-1.5">
        <div class="flex items-baseline justify-between gap-3">
          <label class="text-sm font-medium">{{ META[row.key]?.label ?? row.key }}</label>
          <NText v-if="!row.overridden" depth="3" class="text-[11px]">default</NText>
        </div>
        <NText depth="3" class="text-xs">{{ META[row.key]?.help }}</NText>

        <div class="flex items-center gap-2">
          <NSelect
            v-if="META[row.key]?.unit === 'choice'"
            v-model:value="draft[row.key] as string"
            size="small"
            class="max-w-[220px]"
            :options="[
              { label: 'Invite only', value: 'invite_only' },
              { label: 'Open', value: 'open' },
            ]"
          />
          <NInputNumber
            v-else
            v-model:value="draft[row.key] as number"
            size="small"
            class="max-w-[220px]"
            :min="0"
            :step="META[row.key]?.unit === 'days' ? 1 : 16"
          />
          <NText depth="3" class="text-xs">
            {{
              META[row.key]?.unit === 'days' ? 'days' : META[row.key]?.unit === 'bytes' ? 'MiB' : ''
            }}
          </NText>
          <NButton
            v-if="changed(row)"
            size="small"
            type="primary"
            :loading="saving === row.key"
            @click="save(row)"
          >
            Save
          </NButton>
        </div>

        <NText v-if="META[row.key]?.unit === 'bytes'" depth="3" class="text-[11px]">
          Currently {{ formatBytes(Number(row.value)) }}
        </NText>
      </li>
    </ul>
  </div>
</template>
