<script setup lang="ts">
import {
  NButton,
  NDataTable,
  NInputNumber,
  NSelect,
  NTag,
  NText,
  NTooltip,
  useMessage,
} from 'naive-ui'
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
  /** Null for accounts with no drive of their own — every non-admin (§5.5). */
  root_folder_id: string | null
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
    // The unit belongs in the header, not repeated in every cell.
    title: 'Quota (GiB)',
    key: 'quota',
    width: 150,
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
  {
    title: '',
    key: 'browse',
    width: 90,
    render: (u) =>
      /*
       * `folder_permission()` already resolves an admin to 'owner' on any
       * folder, so this grants nothing new — it just makes the drive reachable.
       * The listing endpoint records an `admin.browse` audit row, and the drive
       * page shows whose files these are.
       */
      u.root_folder_id
        ? h(
            NButton,
            {
              size: 'tiny',
              secondary: true,
              onClick: () => navigateTo(`/drive/${u.root_folder_id}`),
            },
            () => 'Files',
          )
        : h(NText, { depth: 3, class: 'text-xs' }, () => 'no drive'),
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

    <div class="mb-2 flex items-center justify-end">
      <NTooltip :delay="400">
        <template #trigger>
          <NButton
            quaternary
            size="small"
            aria-label="Refresh"
            :loading="pending"
            @click="refresh()"
          >
            <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">
              <path d="M8 2.5a5.5 5.5 0 1 0 5.24 7.2l-1.43-.47A4 4 0 1 1 8 4v1.9l3-2.45L8 1v1.5z" />
            </svg>
          </NButton>
        </template>
        Refresh
      </NTooltip>
    </div>

    <div class="overflow-x-auto">
      <!--
        `scroll-x` is what stops the columns collapsing into each other on a
        narrow screen: without it the table is 100% wide and naive-ui squeezes
        every column to fit, so the widths below are ignored exactly when they
        matter most. With it the table keeps its natural width and the wrapper
        scrolls.
      -->
      <NDataTable
        :columns="columns"
        :data="data?.users ?? []"
        :loading="pending"
        :row-key="(u: AdminUser) => u.id"
        :scroll-x="880"
        size="small"
      />
    </div>
    <NText depth="3" class="mt-3 block text-xs">
      Quotas are per account and apply to everything that account uploads. Seeded admins are listed
      in <code>admin_emails</code> and are promoted again on every sign-in. Opening someone's files
      is recorded in the audit log.
    </NText>
  </div>
</template>
