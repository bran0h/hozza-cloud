<script setup lang="ts">
import type { DropdownOption } from 'naive-ui'
import {
  NButton,
  NCheckbox,
  NDropdown,
  NEmpty,
  NSpace,
  NText,
  useDialog,
  useMessage,
} from 'naive-ui'
import { formatBytes, formatDateTime } from '~/utils/format'

useHead({ title: 'Trash' })

const message = useMessage()
const dialog = useDialog()

interface TrashItem {
  id: string
  name: string
  deleted_at: string
  expires_at: string
  size_bytes?: string | number
  mime_type?: string
  extension?: string | null
}

const { data, pending, refresh } = useFetch<{
  retentionDays: number
  /** Queued for permanent deletion and no longer listed. */
  pendingPurge: number
  folders: TrashItem[]
  files: TrashItem[]
}>('/api/trash', { lazy: true, server: false })

const isEmpty = computed(() => !data.value?.folders.length && !data.value?.files.length)

const selectedFolders = ref<Set<string>>(new Set())
const selectedFiles = ref<Set<string>>(new Set())
const busy = ref(false)

/**
 * Rows the server has accepted for deletion but not finished removing.
 *
 * Never rendered. Everything a person can see already treats these as gone — the
 * listing hides them, the trash count skips them, their bytes are off the storage
 * meter — because a delete that reports itself as "in progress for the next few
 * hours" is a worse experience than one that is simply slow behind the scenes.
 *
 * It exists only to decide whether this page should help the queue along. The
 * work itself belongs to the database and the daily cron: closing the tab, or
 * shutting the machine down, does not abandon any of it.
 */
const pendingPurge = computed(() => data.value?.pendingPurge ?? 0)

const selectedCount = computed(() => selectedFolders.value.size + selectedFiles.value.size)

/** Set while a drain request is in flight, to keep two from overlapping. */
const draining = ref(false)

// Takes a kind rather than the ref itself: Vue unwraps refs in templates, so a
// ref passed from there arrives as a plain Set with nothing to assign back to.
function toggle(kind: 'folder' | 'file', id: string) {
  const target = kind === 'folder' ? selectedFolders : selectedFiles
  const next = new Set(target.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  target.value = next
}

function clearSelection() {
  selectedFolders.value = new Set()
  selectedFiles.value = new Set()
}

/** Days left before the nightly purge takes it, floored at zero. */
function daysLeft(expiresAt: string): number {
  return Math.max(0, Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 86_400_000))
}

/*
 * The drive suppresses the native context menu and shows its own. Without the
 * same here, right-clicking in the trash produced the *browser's* menu — Share,
 * Save As, Inspect — which is both inconsistent and nonsense for something that
 * has been deleted.
 *
 * Only the two actions that make sense here are offered; nothing that acts on a
 * live file belongs in the trash.
 */
const menu = reactive({ show: false, x: 0, y: 0 })

function openMenu(e: MouseEvent, item?: { kind: 'folder' | 'file'; id: string }) {
  // Right-clicking an unselected row acts on that row; right-clicking one that
  // is already part of a selection keeps the selection.
  if (item) {
    const set = item.kind === 'folder' ? selectedFolders : selectedFiles
    if (!set.value.has(item.id)) {
      clearSelection()
      toggle(item.kind, item.id)
    }
  }

  menu.show = false
  menu.x = e.clientX
  menu.y = e.clientY
  nextTick(() => {
    menu.show = true
  })
}

const menuOptions = computed<DropdownOption[]>(() => {
  if (!selectedCount.value) {
    return isEmpty.value
      ? [{ label: 'The trash is empty', key: 'noop', disabled: true }]
      : [{ label: 'Empty trash', key: 'empty' }]
  }
  const n = selectedCount.value
  return [
    { label: n === 1 ? 'Restore' : `Restore ${n} items`, key: 'restore' },
    { type: 'divider', key: 'd0' },
    { label: n === 1 ? 'Delete permanently' : `Delete ${n} permanently`, key: 'purge' },
  ]
})

function onMenuSelect(key: string) {
  menu.show = false
  if (key === 'restore') restore()
  else if (key === 'purge') confirmPurge(false)
  else if (key === 'empty') confirmPurge(true)
}

async function restore() {
  // The toolbar button disables itself while loading; the context menu does not.
  if (busy.value) return

  busy.value = true
  try {
    const res = await $fetch<{ skipped: unknown[] }>('/api/trash/restore', {
      method: 'POST',
      body: { folderIds: [...selectedFolders.value], fileIds: [...selectedFiles.value] },
    })
    if (res.skipped.length) message.warning(`${res.skipped.length} item(s) could not be restored`)
    else message.success('Restored')
    clearSelection()
    await refresh()
  } catch (e: any) {
    message.error(e?.data?.message ?? 'Could not restore')
  } finally {
    busy.value = false
  }
}

function confirmPurge(all = false) {
  const n = all
    ? (data.value?.folders.length ?? 0) + (data.value?.files.length ?? 0)
    : selectedCount.value
  if (!n) return

  dialog.error({
    title: all ? 'Empty the trash?' : 'Delete permanently?',
    content: `${n} item${n === 1 ? '' : 's'} will be deleted for good, along with the stored files. This cannot be undone.`,
    positiveText: 'Delete permanently',
    negativeText: 'Cancel',
    onPositiveClick: () => {
      void requestPurge(all)
    },
  })
}

/**
 * Asks the server to delete these for good, and does not wait for it to finish.
 *
 * One short request: it records the request against the rows and starts on them.
 * What it does not get through stays recorded, and is finished by the next drain
 * from this page or by the nightly task.
 *
 * Both earlier shapes were wrong in the same way — they made the browser
 * responsible for work that outlives it. Doing it all in one call ran past the
 * function's 60-second limit and failed over a partly-completed delete; looping
 * from here made each call short but abandoned the rest the moment the tab was
 * closed or the machine was shut down.
 */
async function requestPurge(all: boolean) {
  busy.value = true
  try {
    const res = await $fetch<{ queued: number; deleted: number; hasMore: boolean }>(
      '/api/trash/purge',
      {
        method: 'POST',
        body: all
          ? { all: true }
          : { folderIds: [...selectedFolders.value], fileIds: [...selectedFiles.value] },
      },
    )

    clearSelection()
    // The rows are already out of the listing on the server's side, queued or
    // not, so this reflects the delete immediately either way.
    await refresh()

    message.success('Deleted')

    /*
     * Nudge the rest along quietly.
     *
     * Nothing is said about it and nothing is shown: as far as the person is
     * concerned the items are gone — they are out of the trash, out of the trash
     * count, and their bytes are already off the storage meter. This only decides
     * how soon R2 catches up, and the daily cron finishes whatever it does not.
     */
    if (res.hasMore) void keepDraining()
  } catch (e: any) {
    message.error(e?.data?.message ?? 'Could not delete')
  } finally {
    busy.value = false
  }
}

/**
 * Nudges the queue along while this page is open, so an emptied trash finishes
 * in seconds rather than at 03:00.
 *
 * Entirely optional — every batch it does not get to is still queued, and the
 * nightly task finishes the job. Leaving the page just means the rest happens
 * later, not that it stops.
 */
async function keepDraining() {
  if (draining.value) return
  draining.value = true
  try {
    for (let round = 0; round < 200; round++) {
      const res = await $fetch<{ deleted: number; hasMore: boolean }>('/api/trash/drain', {
        method: 'POST',
      })
      await refresh()
      if (!res.hasMore) break
      // A round that deletes nothing while still claiming more would spin; the
      // task can sort out whatever is stuck.
      if (!res.deleted) break
    }
  } catch {
    // Nothing is lost by a failed nudge: the queue is in the database.
  } finally {
    draining.value = false
  }
}

/*
 * Anything left queued when the page loads is picked up here.
 *
 * Someone who emptied a large trash and closed the tab comes back to a trash
 * that is already empty and a queue still draining — this makes their visit
 * finish it, rather than waiting for the nightly task.
 */
watch(pendingPurge, (n) => {
  if (n > 0) void keepDraining()
})
</script>

<template>
  <div class="min-h-[calc(100vh-104px)]" @contextmenu.prevent="openMenu($event)">
    <div class="mb-5 flex flex-wrap items-center justify-between gap-4">
      <div>
        <NText class="text-base font-semibold">Trash</NText>
        <NText v-if="data" depth="3" class="mt-0.5 block text-xs">
          Items are deleted for good {{ data.retentionDays }} days after you move them here.
        </NText>
      </div>

      <NSpace :size="10" align="center">
        <NButton size="small" @click="navigateTo('/drive')"> Back to drive </NButton>
        <NButton v-if="selectedCount" size="small" :loading="busy" @click="restore">
          Restore {{ selectedCount }}
        </NButton>
        <NButton
          v-if="selectedCount"
          size="small"
          type="error"
          ghost
          :loading="busy"
          @click="confirmPurge(false)"
        >
          Delete permanently
        </NButton>
        <NButton
          v-else-if="!isEmpty"
          size="small"
          type="error"
          ghost
          :loading="busy"
          @click="confirmPurge(true)"
        >
          Empty trash
        </NButton>
      </NSpace>
    </div>

    <BrowserSkeleton v-if="pending && !data" view="list" :count="5" />

    <NEmpty v-else-if="isEmpty" description="Nothing in the trash" class="py-16" />

    <div v-else class="flex flex-col gap-0.5">
      <label
        v-for="f in data?.folders ?? []"
        :key="f.id"
        class="hover:bg-line/40 flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5"
      >
        <NCheckbox :checked="selectedFolders.has(f.id)" @update:checked="toggle('folder', f.id)" />
        <BrowserFileTypeIcon src="/icons/filetypes/folder.svg" class="size-6 flex-none" />
        <span class="min-w-0 flex-1 truncate text-[13px]">{{ f.name }}</span>
        <NText depth="3" class="hidden text-xs sm:block whitespace-nowrap">
          deleted {{ formatDateTime(f.deleted_at) }}
        </NText>
        <NText depth="3" class="w-20 text-right text-xs tabular-nums whitespace-nowrap">
          {{ daysLeft(f.expires_at) }}d left
        </NText>
      </label>

      <label
        v-for="f in data?.files ?? []"
        :key="f.id"
        class="hover:bg-line/40 flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5"
        @contextmenu.prevent.stop="openMenu($event, { kind: 'file', id: f.id })"
      >
        <NCheckbox :checked="selectedFiles.has(f.id)" @update:checked="toggle('file', f.id)" />
        <BrowserFileTypeIcon src="/icons/filetypes/generic.svg" class="size-6 flex-none" />
        <span class="min-w-0 flex-1 truncate text-[13px]">{{ f.name }}</span>
        <NText depth="3" class="w-20 text-right text-xs tabular-nums whitespace-nowrap">
          {{ formatBytes(f.size_bytes ?? 0) }}
        </NText>
        <NText depth="3" class="hidden text-xs sm:block whitespace-nowrap">
          deleted {{ formatDateTime(f.deleted_at) }}
        </NText>
        <NText depth="3" class="w-20 text-right text-xs tabular-nums whitespace-nowrap">
          {{ daysLeft(f.expires_at) }}d left
        </NText>
      </label>
    </div>

    <NDropdown
      trigger="manual"
      placement="bottom-start"
      :show="menu.show"
      :x="menu.x"
      :y="menu.y"
      :options="menuOptions"
      @select="onMenuSelect"
      @clickoutside="menu.show = false"
    />
  </div>
</template>
