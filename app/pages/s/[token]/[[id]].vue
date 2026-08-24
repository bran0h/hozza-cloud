<script setup lang="ts">
import {
  NBreadcrumb,
  NBreadcrumbItem,
  NButton,
  NCard,
  NDropdown,
  NEmpty,
  NInput,
  NModal,
  NResult,
  NSpace,
  NText,
  useDialog,
  useMessage,
} from 'naive-ui'
import type { DropdownOption } from 'naive-ui'
import { sortItems } from '~/composables/useDrivePrefs'
import type { FileRow, FolderRow, ShareListing } from '~~/shared/types'

definePageMeta({ layout: false })

const route = useRoute()
const message = useMessage()
const dialog = useDialog()
const supabase = useSupabaseClient()
const user = useSupabaseUser()
const { load: loadIcons } = useIcons()
const { sortKey, sortDir } = useDrivePrefs()
const mode = useThemeMode()

const token = computed(() => route.params.token as string)
const folderId = computed(() => (route.params.id as string) || null)

const endpoint = computed(() =>
  folderId.value
    ? `/api/share/${token.value}/folders/${folderId.value}`
    : `/api/share/${token.value}`,
)

const { data, error, refresh } = await useFetch<ShareListing>(() => endpoint.value, {
  key: () => `share-${token.value}-${folderId.value ?? 'root'}`,
  watch: [endpoint],
})

await loadIcons()

const status = computed(() => (error.value as any)?.statusCode ?? null)
const needsPassword = computed(() => status.value === 401)
const isExpired = computed(() => status.value === 410)
const notFound = computed(() => status.value === 404)

useHead({ title: () => data.value?.folder?.name ?? 'Shared folder' })

/*
 * A link can be revoked, expire, or have its folder trashed while this page is
 * open. Nothing here would notice: the listing was fetched once and the page
 * has no session to go stale.
 *
 * Not polled while the password gate is up — there is nothing to lose access to
 * until it is answered.
 */
const { lost: accessLost } = useAccessWatch({
  endpoint: () => {
    if (needsPassword.value || isExpired.value || notFound.value) return null
    const id = folderId.value
    return `/api/share/${token.value}/access${id ? `?folderId=${id}` : ''}`
  },
  permission: () => data.value?.permission ?? null,
  onChanged: () => refresh(),
})

const pageBg = computed(() => (mode.value === 'dark' ? '#131418' : '#f5f5f5'))
const canUpload = computed(() => data.value?.permission === 'upload')

const sortedFolders = computed(() =>
  sortItems<FolderRow>((data.value?.folders ?? []) as FolderRow[], sortKey.value, sortDir.value),
)
const sortedFiles = computed(() =>
  sortItems<FileRow>((data.value?.files ?? []) as FileRow[], sortKey.value, sortDir.value),
)

// ── password gate ───────────────────────────────────────────────────────────
const password = ref('')
const unlocking = ref(false)

async function unlock() {
  if (!password.value) return
  unlocking.value = true
  try {
    await $fetch(`/api/share/${token.value}/verify`, {
      method: 'POST',
      body: { password: password.value },
    })
    password.value = ''
    await refresh()
  } catch (e: any) {
    message.error(e?.data?.message ?? 'Incorrect password')
  } finally {
    unlocking.value = false
  }
}

// ── navigation & download ───────────────────────────────────────────────────
function openFolder(id: string) {
  navigateTo(`/s/${token.value}/${id}`)
}

// Same in-place viewer as the drive; only the URL base differs.
const viewerIndex = ref<number | null>(null)

function openFile(id: string) {
  const at = sortedFiles.value.findIndex((f) => f.id === id)
  if (at === -1) {
    window.open(`/api/share/${token.value}/files/${id}/url`, '_blank', 'noopener')
    return
  }
  viewerIndex.value = at
}

function fileSrc(file: { id: string }, opts?: { download?: boolean }) {
  return `/api/share/${token.value}/files/${file.id}/url${opts?.download ? '?download=1' : ''}`
}

// ── context menu ────────────────────────────────────────────────────────────
/*
 * The share view had no menu at all: right-click fell through to the browser's
 * own, and the card's kebab emitted an event nothing listened for. Everything
 * offered here is something the visitor can actually do — download always,
 * remove only for what they added themselves.
 */
const menu = reactive({ show: false, x: 0, y: 0 })
const target = ref<{ kind: 'file' | 'folder'; id: string; name: string; mine: boolean } | null>(
  null,
)

function openMenu(
  e: MouseEvent,
  kind: 'file' | 'folder',
  row: { id: string; name: string; mine?: boolean },
) {
  target.value = { kind, id: row.id, name: row.name, mine: Boolean(row.mine) }
  showAt(e)
}

/** Right-click on the background: acts on the folder you are looking at. */
function openBackgroundMenu(e: MouseEvent) {
  // Cards stop propagation, but a bubbled event would otherwise replace the
  // item menu with this one.
  if ((e.target as HTMLElement | null)?.closest('[data-browser-item]')) return
  target.value = null
  showAt(e)
}

function showAt(e: MouseEvent) {
  menu.show = false
  menu.x = e.clientX
  menu.y = e.clientY
  // Re-show next tick, or naive-ui keeps the previous position.
  nextTick(() => {
    menu.show = true
  })
}

const menuOptions = computed<DropdownOption[]>(() => {
  const t = target.value

  // Background menu: whatever can be done to this folder as a whole.
  if (!t) {
    if (!canUpload.value) {
      return [{ label: 'Nothing to do here', key: 'noop', disabled: true }]
    }
    return [
      { label: 'Upload files…', key: 'upload' },
      { label: 'New folder…', key: 'new-folder' },
    ]
  }

  const options: DropdownOption[] =
    t.kind === 'file'
      ? [
          { label: 'Open', key: 'open' },
          { label: 'Download', key: 'download' },
        ]
      : [{ label: 'Open', key: 'open' }]

  // Deleting is offered only for what this visitor added, and only on links
  // that accept uploads — the server enforces both regardless.
  if (canUpload.value && t.mine) {
    options.push({ type: 'divider', key: 'd0' }, { label: 'Remove', key: 'remove' })
  }
  return options
})

function onMenuSelect(key: string) {
  menu.show = false

  if (key === 'upload') return pickFiles()
  if (key === 'new-folder') {
    showNewFolder.value = true
    return
  }

  const t = target.value
  if (!t) return

  if (key === 'open') return t.kind === 'file' ? openFile(t.id) : openFolder(t.id)
  if (key === 'download') return download(t.id)
  if (key === 'remove') return confirmRemove(t)
}

function download(id: string) {
  window.location.href = `/api/share/${token.value}/files/${id}/url?download=1`
}

function confirmRemove(t: { kind: 'file' | 'folder'; id: string; name: string }) {
  dialog.warning({
    title: t.kind === 'file' ? 'Remove this file?' : 'Remove this folder?',
    content: `“${t.name}” goes to the owner's trash. You will not be able to restore it yourself.`,
    positiveText: 'Remove',
    negativeText: 'Keep',
    onPositiveClick: async () => {
      try {
        await $fetch(
          t.kind === 'file'
            ? `/api/share/${token.value}/files/${t.id}`
            : `/api/share/${token.value}/folders/${t.id}`,
          { method: 'DELETE' },
        )
        await refresh()
        message.success('Removed')
      } catch (e: any) {
        message.error(e?.data?.message ?? 'Could not remove that')
      }
    },
  })
}

// Touch equivalent of a right-click on the background.
const bgPress = useLongPress((e) => openBackgroundMenu(e as unknown as MouseEvent))

// ── new folder (upload-permission links only) ───────────────────────────────
const showNewFolder = ref(false)
const newFolderName = ref('')
const creating = ref(false)

async function createFolder() {
  const name = newFolderName.value.trim()
  if (!name || !data.value) return
  creating.value = true
  try {
    await $fetch(`/api/share/${token.value}/folders`, {
      method: 'POST',
      body: { parentId: data.value.folder.id, name },
    })
    showNewFolder.value = false
    newFolderName.value = ''
    await refresh()
  } catch (e: any) {
    message.error(e?.data?.message ?? 'Could not create the folder')
  } finally {
    creating.value = false
  }
}

// ── session ─────────────────────────────────────────────────────────────────
/*
 * A share page carries no app chrome, so someone who followed a link while
 * signed in had no way to sign out or reach their own drive from here.
 */
const signingOut = ref(false)

async function signOut() {
  signingOut.value = true
  try {
    await supabase.auth.signOut({ scope: 'local' })
  } catch {
    // A failed revoke must not strand someone on a page they think they left.
  } finally {
    window.location.reload()
  }
}

// ── upload (upload-permission links only) ───────────────────────────────────
const fileInput = ref<HTMLInputElement>()
const { enqueue, items: uploads } = useUploader()

function pickFiles() {
  fileInput.value?.click()
}

/*
 * Drag and drop, which the share view simply did not have — an upload link
 * accepted files only through the button, while the drive next to it took a
 * drop. Same enqueue path, authorised by the token rather than a session.
 */
const dragging = ref(false)
let dragDepth = 0

function onDragEnter() {
  if (!canUpload.value) return
  dragDepth++
  dragging.value = true
}

function onDragLeave() {
  dragDepth--
  if (dragDepth <= 0) {
    dragDepth = 0
    dragging.value = false
  }
}

async function onDrop(e: DragEvent) {
  dragDepth = 0
  dragging.value = false
  if (!canUpload.value || !data.value || !e.dataTransfer) return

  /*
   * Files only, no directory recreation: creating the tree needs a folder
   * endpoint per level, and a dropped folder here would silently flatten. The
   * New folder button is the honest way to do that on a share link.
   */
  const files = [...e.dataTransfer.files]
  if (files.length) enqueue(files, data.value.folder.id, { shareToken: token.value })
}

/** Uploads landing in the folder on screen, shown as placeholders. */
const pendingUploads = computed(() => {
  const id = data.value?.folder.id
  if (!id) return []
  return uploads.value.filter(
    (u) =>
      u.folderId === id && u.state !== 'done' && u.state !== 'cancelled' && u.state !== 'error',
  )
})

function onPicked(e: Event) {
  const input = e.target as HTMLInputElement
  if (input.files?.length && data.value) {
    enqueue(input.files, data.value.folder.id, { shareToken: token.value })
  }
  input.value = ''
}

// Finished uploads go straight into the listing, as on the drive: refetching
// per file re-sorted the grid under the cursor on every one.
watch(
  () => uploads.value.filter((u) => u.state === 'done').length,
  (now, before) => {
    if (now <= before || !data.value) return

    const listing = data.value as any
    const have = new Set((listing.files ?? []).map((f: any) => f.id))
    const arrivals = uploads.value
      .filter((u) => u.state === 'done' && u.row && u.folderId === listing.folder.id)
      .map((u) => u.row as any)
      .filter((row) => row && !have.has(row.id))

    if (!arrivals.length) return

    /*
     * A whole new object, not `listing.files = ...`.
     *
     * useAsyncData's `data` is a shallowRef in Nuxt 4, so assigning a property
     * of the payload changes it without telling anyone: the placeholders
     * disappeared as each upload finished and the file only appeared after a
     * reload.
     */
    data.value = { ...listing, files: [...(listing.files ?? []), ...arrivals] }
  },
)
</script>

<template>
  <div class="relative min-h-screen" :style="{ backgroundColor: pageBg }">
    <header class="flex items-center justify-between border-b border-line px-5 py-3">
      <BrandLogo :height="26" />
      <div class="flex items-center gap-2">
        <!-- Only for someone who is signed in: an anonymous visitor has no
             session to leave and no drive to go to. -->
        <template v-if="user">
          <NText depth="3" class="text-xs max-[620px]:hidden">{{ user.email }}</NText>
          <NButton size="small" quaternary @click="navigateTo('/drive')"> My drive </NButton>
          <NButton size="small" quaternary :loading="signingOut" @click="signOut">
            Sign out
          </NButton>
        </template>
        <ThemeToggle />
      </div>
    </header>

    <main
      class="relative mx-auto max-w-[1200px] px-5 pt-6 pb-16"
      @contextmenu.prevent="openBackgroundMenu($event)"
      @dragenter.prevent="onDragEnter"
      @dragleave.prevent="onDragLeave"
      @dragover.prevent
      @drop.prevent="onDrop"
      @touchstart.passive="bgPress.onTouchstart"
      @touchmove.passive="bgPress.onTouchmove"
      @touchend="bgPress.onTouchend"
      @touchcancel="bgPress.onTouchcancel"
    >
      <NCard v-if="needsPassword" class="mx-auto mt-[12vh] max-w-[360px]">
        <NSpace vertical size="large">
          <NText strong> This link is password protected </NText>
          <NInput
            v-model:value="password"
            type="password"
            show-password-on="click"
            placeholder="Password"
            autofocus
            @keydown.enter="unlock"
          />
          <NButton type="primary" block :loading="unlocking" @click="unlock"> Unlock </NButton>
        </NSpace>
      </NCard>

      <NResult
        v-else-if="isExpired"
        status="warning"
        title="This link has expired"
        description="Ask whoever shared it for a new one."
      />

      <NResult
        v-else-if="notFound || error"
        status="404"
        title="Link not found"
        description="It may have been revoked, or the address may be wrong."
      />

      <template v-else-if="data">
        <div class="mb-5 flex flex-wrap items-center justify-between gap-4 select-none">
          <NBreadcrumb>
            <NBreadcrumbItem @click="navigateTo(`/s/${token}`)">
              {{ data.breadcrumbs.length || !data.isRoot ? 'Shared' : data.folder.name }}
            </NBreadcrumbItem>
            <NBreadcrumbItem
              v-for="crumb in data.breadcrumbs.slice(1)"
              :key="crumb.id"
              @click="openFolder(crumb.id)"
            >
              {{ crumb.name }}
            </NBreadcrumbItem>
            <NBreadcrumbItem v-if="!data.isRoot">
              {{ data.folder.name }}
            </NBreadcrumbItem>
          </NBreadcrumb>

          <div v-if="canUpload" class="flex items-center gap-2">
            <NButton size="small" @click="showNewFolder = true"> New folder </NButton>
            <NButton size="small" type="primary" @click="pickFiles"> Upload </NButton>
          </div>
        </div>

        <NEmpty
          v-if="!sortedFolders.length && !sortedFiles.length && !pendingUploads.length"
          :description="canUpload ? 'Nothing here yet — you can add files' : 'This folder is empty'"
          style="padding: 64px 0"
        >
          <template v-if="canUpload" #extra>
            <NButton size="small" @click="pickFiles"> Choose files </NButton>
          </template>
        </NEmpty>

        <template v-else>
          <section v-if="sortedFolders.length" class="mb-7">
            <NText depth="3" class="mb-2.5 block text-xs tracking-[0.04em] uppercase select-none">
              Folders
            </NText>
            <div class="browser-grid">
              <BrowserFolderCard
                v-for="f in sortedFolders"
                :key="f.id"
                :folder="f"
                @open="openFolder(f.id)"
                @contextmenu="openMenu($event, 'folder', f)"
              />
            </div>
          </section>

          <section v-if="sortedFiles.length || pendingUploads.length" class="mb-7">
            <NText depth="3" class="mb-2.5 block text-xs tracking-[0.04em] uppercase select-none">
              Files
            </NText>
            <div class="browser-grid">
              <BrowserPendingCard v-for="u in pendingUploads" :key="u.id" :item="u" />
              <BrowserFileCard
                v-for="f in sortedFiles"
                :key="f.id"
                :file="f"
                :thumb-src="`/api/share/${token}/files/${f.id}/url?variant=thumb`"
                @open="openFile(f.id)"
                @contextmenu="openMenu($event, 'file', f)"
              />
            </div>
          </section>
        </template>
      </template>
    </main>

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

    <NModal
      v-model:show="showNewFolder"
      preset="dialog"
      title="New folder"
      positive-text="Create"
      negative-text="Cancel"
      :loading="creating"
      @positive-click="createFolder"
    >
      <NInput
        v-model:value="newFolderName"
        placeholder="Folder name"
        autofocus
        @keydown.enter="createFolder"
      />
    </NModal>

    <div
      v-if="dragging"
      class="border-brand bg-brand/8 pointer-events-none absolute inset-0 z-400 grid place-items-center rounded-xl border-2 border-dashed text-[15px] font-medium select-none"
    >
      <span>Drop files to upload</span>
    </div>

    <ViewerFileViewer
      v-model:index="viewerIndex"
      :files="sortedFiles as any[]"
      :src-for="fileSrc"
    />

    <input ref="fileInput" type="file" multiple hidden @change="onPicked" />
    <BrowserUploadQueue />

    <AccessLostModal
      :show="accessLost"
      to="/"
      action-label="Leave"
      title="This link no longer works"
      description="The folder has stopped being shared, or the link has expired."
    />
  </div>
</template>
