<script setup lang="ts">
import { NButton, NDataTable, NInputNumber, NSelect, NTag, NText, useMessage } from 'naive-ui'
import type { DataTableColumns } from 'naive-ui'
import { formatBytes } from '~/utils/format'

definePageMeta({ middleware: 'admin' })
useHead({ title: 'Users · Admin' })

const message = useMessage()

interface AdminUser {
  id: string
  email: string
  full_name: string | null
  role: 'admin' | 'user'
  quota_bytes: number
  used_bytes: number
  created_at: string
  seeded_admin: boolean
}

const { data, pending, refresh } = await useFetch<{ users: AdminUser[] }>('/api/admin/users', {
  lazy: true,
  server: false,
})

const { profile } = useProfile()
const busy = ref<string | null>(null)

async function patch(id: string, body: Record<string, unknown>, what: string) {
  busy.value = id
  try {
    await $fetch(`/api/admin/users/${id}`, { method: 'PATCH', body })
    await refresh()
    message.success(what)
  } catch (e: any) {
    message.error(e?.data?.message ?? 'Could not save')
  } finally {
    busy.value = null
  }
}

const GIB = 1024 ** 3

const columns = computed<DataTableColumns<AdminUser>>(() => [
  {
    title: 'User',
    key: 'email',
    minWidth: 200,
    render: (u) =>
      h('div', { class: 'flex min-w-0 flex-col' }, [
        h('span', { class: 'truncate text-[13px]' }, u.email),
        u.full_name ? h(NText, { depth: 3, class: 'text-xs' }, () => u.full_name) : null,
      ]),
  },
  {
    title: 'Role',
    key: 'role',
    width: 150,
    render: (u) =>
      // A seeded admin is re-promoted by the login trigger, so a control that
      // appears to demote them would quietly undo itself.
      u.seeded_admin
        ? h(NTag, { size: 'small', type: 'success', bordered: false }, () => 'admin (seeded)')
        : h(NSelect, {
            value: u.role,
            size: 'small',
            disabled: busy.value === u.id || u.id === profile.value?.id,
            options: [
              { label: 'admin', value: 'admin' },
              { label: 'user', value: 'user' },
            ],
            'onUpdate:value': (role: string) => patch(u.id, { role }, `${u.email} is now ${role}`),
          }),
  },
  {
    title: 'Quota',
    key: 'quota',
    width: 170,
    render: (u) =>
      h(NInputNumber, {
        value: Math.round((u.quota_bytes / GIB) * 10) / 10,
        size: 'small',
        min: 0,
        step: 1,
        disabled: busy.value === u.id,
        // Committed on blur/enter rather than per keystroke: each change is a
        // write and an audit row.
        'onUpdate:value': () => {},
        onBlur: (e: FocusEvent) => {
          const raw = (e.target as HTMLInputElement).value.replace(/[^\d.]/g, '')
          const gib = Number(raw)
          if (!raw || Number.isNaN(gib)) return
          const bytes = Math.round(gib * GIB)
          if (bytes === u.quota_bytes) return
          patch(u.id, { quotaBytes: bytes }, `Quota for ${u.email} set to ${gib} GiB`)
        },
        formatter: (v: string | number | null) => (v === null ? '' : `${v} GiB`),
        parse: (v: string) => Number(v.replace(/[^\d.]/g, '')) || 0,
      }),
  },
  {
    title: 'Used',
    key: 'used',
    width: 150,
    render: (u) =>
      h('div', { class: 'flex flex-col gap-1' }, [
        h('span', { class: 'text-xs' }, formatBytes(u.used_bytes)),
        h('div', { class: 'h-1 w-full overflow-hidden rounded bg-black/10 dark:bg-white/15' }, [
          h('div', {
            class: 'h-full rounded bg-brand',
            style: {
              width: `${Math.min(100, u.quota_bytes ? (u.used_bytes / u.quota_bytes) * 100 : 0)}%`,
            },
          }),
        ]),
      ]),
  },
  {
    title: 'Joined',
    key: 'created_at',
    width: 120,
    render: (u) => h(NText, { depth: 3, class: 'text-xs' }, () => formatDate(u.created_at)),
  },
])

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}
</script>

<template>
  <div>
    <AdminNav />
    <div class="overflow-x-auto">
      <NDataTable
        :columns="columns"
        :data="data?.users ?? []"
        :loading="pending"
        :row-key="(u: AdminUser) => u.id"
        size="small"
      />
    </div>
    <NText depth="3" class="mt-3 block text-xs">
      Quotas are per account and apply to everything that account uploads. Seeded admins are listed
      in <code>admin_emails</code> and are promoted again on every sign-in.
    </NText>
    <NButton class="mt-4" size="small" :loading="pending" @click="refresh()"> Refresh </NButton>
  </div>
</template>
