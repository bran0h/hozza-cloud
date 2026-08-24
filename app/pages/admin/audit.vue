<script setup lang="ts">
import { NButton, NInput, NSelect, NText } from 'naive-ui'

definePageMeta({ middleware: 'admin' })
useHead({ title: 'Audit log · Admin' })

interface AuditEvent {
  id: number
  created_at: string
  actor_email: string | null
  action: string
  subject_type: string | null
  subject_id: string | null
  metadata: Record<string, unknown>
  ip: string | null
}

const action = ref<string | null>(null)
const actor = ref('')
const events = ref<AuditEvent[]>([])
const nextBefore = ref<number | null>(null)
const loading = ref(false)

/** Prefixes, so one entry covers a whole family of actions. */
const ACTIONS = [
  'user',
  'settings',
  'icon',
  'share',
  'file',
  'folder',
  'trash',
  'maintenance',
  'mail',
]

async function load(more = false) {
  loading.value = true
  try {
    const res = await $fetch<{ events: AuditEvent[]; nextBefore: number | null }>(
      '/api/admin/audit',
      {
        query: {
          action: action.value || undefined,
          actor: actor.value.trim() || undefined,
          before: more ? (nextBefore.value ?? undefined) : undefined,
        },
      },
    )
    events.value = more ? [...events.value, ...res.events] : res.events
    nextBefore.value = res.nextBefore
  } finally {
    loading.value = false
  }
}

// Refetch from the top whenever a filter changes, never appending across them.
watch([action, actor], () => load(), { immediate: false })
onMounted(() => load())

function when(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** The metadata that is worth reading at a glance, not the whole object. */
function summarise(e: AuditEvent) {
  const m = e.metadata ?? {}
  const parts = Object.entries(m)
    .filter(([, v]) => v !== null && v !== '' && !(Array.isArray(v) && !v.length))
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`)
  return parts.join(' · ')
}
</script>

<template>
  <div>
    <AdminNav />

    <div class="mb-4 flex flex-wrap items-center gap-2">
      <NSelect
        v-model:value="action"
        size="small"
        class="w-[180px]"
        clearable
        placeholder="Any action"
        :options="ACTIONS.map((a) => ({ label: a, value: a }))"
      />
      <NInput
        v-model:value="actor"
        size="small"
        class="w-[220px]"
        clearable
        placeholder="Filter by who"
      />
    </div>

    <div v-if="loading && !events.length" class="shimmer h-40 rounded-lg" />

    <NText v-else-if="!events.length" depth="3" class="block text-sm">
      Nothing recorded yet.
    </NText>

    <div v-else class="overflow-x-auto">
      <table class="w-full min-w-[720px] border-collapse text-left text-[13px]">
        <thead>
          <tr class="border-b border-black/10 dark:border-white/10">
            <th class="py-2 pr-3 font-medium whitespace-nowrap">When</th>
            <th class="py-2 pr-3 font-medium whitespace-nowrap">Who</th>
            <th class="py-2 pr-3 font-medium whitespace-nowrap">Action</th>
            <th class="py-2 pr-3 font-medium whitespace-nowrap">Details</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="e in events"
            :key="e.id"
            class="border-b border-black/5 align-top dark:border-white/5"
          >
            <td class="py-2 pr-3 whitespace-nowrap opacity-70">{{ when(e.created_at) }}</td>
            <td class="max-w-[200px] truncate py-2 pr-3 whitespace-nowrap">
              {{ e.actor_email ?? 'system' }}
            </td>
            <td class="py-2 pr-3 font-mono text-xs whitespace-nowrap">{{ e.action }}</td>
            <td
              class="max-w-[420px] truncate py-2 pr-3 text-xs whitespace-nowrap opacity-80"
              :title="summarise(e)"
            >
              {{ summarise(e) }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <NButton v-if="nextBefore" class="mt-4" size="small" :loading="loading" @click="load(true)">
      Load more
    </NButton>
  </div>
</template>
