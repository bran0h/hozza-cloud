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
  NTooltip,
  useDialog,
  useMessage,
} from 'naive-ui'
import type { DropdownOption } from 'naive-ui'
import { sortItems } from '~/composables/useDrivePrefs'
import type { FileRow, FolderRow, ShareListing } from '~~/shared/types'
// Imported by hand for the same reason as the drive's dialog: the auto-import
// name of anything under components/share is easy to get wrong, and wrong only
// shows up at render time.
import SharedFileView from '~/components/share/SharedFile.vue'

definePageMeta({ layout: false })

const route = useRoute()
const message = useMessage()
const dialog = useDialog()
const supabase = useSupabaseClient()
const user = useSupabaseUser()
const { load: loadIcons } = useIcons()
const { sortKey, sortDir, view, gridClass, gridStyle } = useDrivePrefs()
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

/*
 * A token points at a folder or at a single file, and the landing endpoint says
 * which. Everything below this line is the folder case; the file case is one
 * component with no folder, breadcrumb or owner in sight.
 */
/*
 * A token points at a folder or a single file, and a file share carries no
 * folder at all — so every `data.folder` read below has to allow for its
 * absence. Reading `data.value?.folder.id` threw "Cannot read properties of
 * undefined" and took the whole page down before it could render the file.
 */
const isFileShare = computed(() => (data.value as any)?.kind === 'file')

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
    // Downloading the folder you are looking at works on a read-only link too:
    // it is a read, and it is often the whole reason the link was sent.
    const folder = data.value?.folder?.id
      ? [{ label: 'Download this folder as zip', key: 'zip' }]
      : []

    if (!canUpload.value) {
      return folder.length ? folder : [{ label: 'Nothing to do here', key: 'noop', disabled: true }]
    }
    if (needsSignIn.value) return [...folder, { label: 'Sign in to upload…', key: 'upload' }]
    return [
      ...folder,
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
      : [
          { label: 'Open', key: 'open' },
          { label: 'Download as zip', key: 'zip' },
        ]

  // Moving and deleting are offered only for what this visitor added, and only
  // on links that accept uploads — the server enforces both regardless.
  if (canUpload.value && t.mine) {
    options.push({ type: 'divider', key: 'd0' })

    /*
     * Only where there is somewhere to go. At the share's own root the folder
     * above is outside the share, so there is no "up" to offer — and the shared
     * folder itself is the boundary, never a thing to relocate.
     */
    if (parentFolderId.value) options.push({ label: 'Move up one folder', key: 'move-up' })

    options.push({ label: 'Remove', key: 'remove' })
  }
  return options
})

function onMenuSelect(key: string) {
  menu.show = false

  if (key === 'zip') return downloadZip(target.value?.kind === 'folder' ? target.value.id : null)
  if (key === 'upload') return pickFiles()
  if (key === 'new-folder') {
    showNewFolder.value = true
    return
  }

  const t = target.value
  if (!t) return

  if (key === 'open') return t.kind === 'file' ? openFile(t.id) : openFolder(t.id)
  if (key === 'download') return download(t.id)
  if (key === 'move-up') return void moveToParent({ id: t.id }, t.kind)
  if (key === 'remove') return confirmRemove(t)
}

/*
 * A plain navigation: the archive is streamed as it is built, so pulling it
 * through JavaScript would mean holding all of it in memory before saving.
 */
function downloadZip(folderId: string | null) {
  const id = folderId ?? data.value?.folder?.id
  if (!id) return
  window.location.href = `/api/share/${token.value}/folders/${id}/zip`
}

function download(id: string) {
  window.location.href = `/api/share/${token.value}/files/${id}/url?download=1`
}

function confirmRemove(t: { kind: 'file' | 'folder'; id: string; name: string }) {
  // `d.loading` spins *and* disables the button. naive-ui awaits the handler
  // but leaves the button enabled, so the dialog sat there for the length of the
  // request and each click sent another delete.
  const d = dialog.warning({
    title: t.kind === 'file' ? 'Remove this file?' : 'Remove this folder?',
    content: `“${t.name}” goes to the owner's trash. You will not be able to restore it yourself.`,
    positiveText: 'Remove',
    negativeText: 'Keep',
    onPositiveClick: async () => {
      d.loading = true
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
      } finally {
        d.loading = false
      }
    },
  })
}

// Touch equivalent of a right-click on the background.
const bgPress = useLongPress((e) => openBackgroundMenu(e as unknown as MouseEvent))

// ── move ────────────────────────────────────────────────────────────────────
/*
 * Everything stays inside the share: the endpoint checks both ends against the
 * shared subtree, and only what you added yourself can be moved. The folder's
 * owner rearranges their own drive from the drive.
 */
const drag = useItemDrag()

/** Whose items these are, so a drag only offers what the server would accept. */
function isMine(row: any) {
  return Boolean(row?.mine)
}

function onDragStart(e: DragEvent, row: any, kind: 'file' | 'folder') {
  if (!canUpload.value || needsSignIn.value || !isMine(row)) {
    // Nothing to drag: the move would be refused, so do not imply otherwise.
    e.preventDefault()
    return
  }
  drag.start(e, {
    fileIds: kind === 'file' ? [row.id] : [],
    folderIds: kind === 'folder' ? [row.id] : [],
  })
}

/** True while a change is being written, so a second drop cannot race it. */
const mutating = ref(false)

async function runMove(body: { folderIds: string[]; fileIds: string[]; targetFolderId: string }) {
  if (!body.folderIds.length && !body.fileIds.length) return
  if (mutating.value) return
  mutating.value = true
  try {
    const res = await $fetch<{
      moved: number
      skipped: Array<{ name?: string; reason: string }>
    }>(`/api/share/${token.value}/move`, { method: 'POST', body })

    await refresh()
    if (res.moved && !res.skipped.length) {
      message.success(`Moved ${res.moved} ${res.moved === 1 ? 'item' : 'items'}`)
    } else if (res.moved) {
      message.warning(`Moved ${res.moved}; ${res.skipped.length} skipped`)
    } else {
      message.warning(`Nothing moved — ${res.skipped[0]?.reason ?? 'not allowed'}`)
    }
  } catch (e: any) {
    message.error(e?.data?.message ?? 'Could not move')
  } finally {
    mutating.value = false
  }
}

async function onDropInto(e: DragEvent, targetFolderId: string) {
  const payload = drag.read(e)
  drag.end()
  if (!payload) return
  await runMove({ ...payload, targetFolderId })
}

/** The folder above this one, as long as it is still inside the share. */
const parentFolderId = computed(() => {
  const d = data.value
  if (!d || d.isRoot) return null
  return d.folder.parentId ?? null
})

async function moveToParent(row: any, kind: 'file' | 'folder') {
  const target = parentFolderId.value
  if (!target) return
  await runMove({
    fileIds: kind === 'file' ? [row.id] : [],
    folderIds: kind === 'folder' ? [row.id] : [],
    targetFolderId: target,
  })
}

// Breadcrumbs are drop targets here too, for dragging back up the share.
const crumbOver = ref<string | null>(null)

/*
 * Both sides must be a real id: `crumbOver` is null when nothing is dragging,
 * and a crumb id is null before the listing arrives — so comparing them
 * directly was `null === null`, and the first crumb rendered highlighted on
 * every first load.
 */
function isCrumbTarget(id: string | null): boolean {
  return id !== null && crumbOver.value === id
}

function onCrumbDragOver(e: DragEvent, id: string | null) {
  if (!id || !isInternalDrag(e) || !drag.canDropInto(id)) return
  if (id === data.value?.folder?.id) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  crumbOver.value = id
}

async function onCrumbDrop(e: DragEvent, id: string | null) {
  crumbOver.value = null
  if (!id || !isInternalDrag(e)) return
  e.preventDefault()
  e.stopPropagation()
  await onDropInto(e, id)
}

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
      body: { parentId: data.value.folder!.id, name },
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
const menuOpen = ref(false)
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

/*
 * Empty for an anonymous visitor: they have no account actions, and the drawer
 * still carries the theme toggle on its own.
 */
const menuItems = computed(() =>
  user.value
    ? [
        { label: 'My drive', run: () => navigateTo('/drive') },
        { label: 'Sign out', run: () => signOut(), loading: signingOut.value },
      ]
    : [],
)

/*
 * Uploading through a link needs an account.
 *
 * Not for the sake of a gate: an anonymous upload has no profile to own it, so
 * it was attributed to whoever created the link and the file came back reading
 * "Owner: you" to the wrong person. Signing in makes the attribution true.
 */
const needsSignIn = computed(() => canUpload.value && !user.value)

function goSignIn() {
  // Back to this exact folder afterwards, not to a generic drive they may not
  // even have.
  return navigateTo({ path: '/login', query: { next: route.fullPath } })
}

// ── upload (upload-permission links only) ───────────────────────────────────
const fileInput = ref<HTMLInputElement>()
const { enqueue, items: uploads } = useUploader()

function pickFiles() {
  if (needsSignIn.value) return goSignIn()
  fileInput.value?.click()
}

/*
 * Drag and drop, which the share view simply did not have — an upload link
 * accepted files only through the button, while the drive next to it took a
 * drop. Same enqueue path, authorised by the token rather than a session.
 */
const dragging = ref(false)
let dragDepth = 0

function onDragEnter(e: DragEvent) {
  // No upload overlay over a move.
  if (isInternalDrag(e) || !canUpload.value) return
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

  // An in-app drag is a move, not an upload — without this, dropping a file
  // into a folder here would upload a second copy of it.
  if (isInternalDrag(e)) return

  if (!canUpload.value || !data.value || !e.dataTransfer) return

  // Better to say why now than to let every file fail with a 401.
  if (needsSignIn.value) {
    message.warning('Sign in to add files to this folder')
    return goSignIn()
  }

  /*
   * Files only, no directory recreation: creating the tree needs a folder
   * endpoint per level, and a dropped folder here would silently flatten. The
   * New folder button is the honest way to do that on a share link.
   */
  const files = [...e.dataTransfer.files]
  if (files.length) enqueue(files, data.value.folder!.id, { shareToken: token.value })
}

/** Uploads landing in the folder on screen, shown as placeholders. */
const pendingUploads = computed(() => {
  const id = data.value?.folder?.id
  if (!id) return []
  return uploads.value.filter(
    (u) =>
      u.folderId === id && u.state !== 'done' && u.state !== 'cancelled' && u.state !== 'error',
  )
})

function onPicked(e: Event) {
  const input = e.target as HTMLInputElement
  if (input.files?.length && data.value) {
    enqueue(input.files, data.value.folder!.id, { shareToken: token.value })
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
    <!-- The same header as the app, so a share link does not look like another
         product. `home` is null: an anonymous visitor has no drive to go to. -->
    <AppHeader :home="user ? '/drive' : null">
      <div class="flex min-w-0 items-center gap-2">
        <!--
          Same treatment as the app: below 720px everything moves into the
          drawer, the theme toggle included — it was sitting next to the
          hamburger while also appearing inside it.

          The hamburger shows for anonymous visitors too: they have no account
          actions, but they still need somewhere to change the theme.
        -->
        <AppMenuButton @open="menuOpen = true" />

        <div class="flex min-w-0 items-center gap-2 max-[720px]:hidden">
          <template v-if="user">
            <span class="block max-w-[200px] truncate text-[13px] opacity-60">
              {{ user.email }}
            </span>

            <!-- Icons, like every other action in the app's header. -->
            <NTooltip :delay="400">
              <template #trigger>
                <NButton
                  quaternary
                  size="small"
                  aria-label="My drive"
                  @click="navigateTo('/drive')"
                >
                  <svg
                    viewBox="0 0 16 16"
                    width="16"
                    height="16"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <path
                      d="M1.5 4A1.5 1.5 0 0 1 3 2.5h3.1L7.4 4H13A1.5 1.5 0 0 1 14.5 5.5v6A1.5 1.5 0 0 1 13 13H3a1.5 1.5 0 0 1-1.5-1.5z"
                    />
                  </svg>
                </NButton>
              </template>
              My drive
            </NTooltip>

            <NTooltip :delay="400">
              <template #trigger>
                <NButton
                  quaternary
                  size="small"
                  :loading="signingOut"
                  aria-label="Sign out"
                  @click="signOut"
                >
                  <svg
                    v-if="!signingOut"
                    viewBox="0 0 16 16"
                    width="16"
                    height="16"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <path
                      d="M6.75 2.5H4A1.5 1.5 0 0 0 2.5 4v8A1.5 1.5 0 0 0 4 13.5h2.75V12H4V4h2.75z"
                      opacity=".85"
                    />
                    <path
                      d="M10.28 4.72 9.22 5.78l1.47 1.47H6.5v1.5h4.19l-1.47 1.47 1.06 1.06L13.56 8z"
                    />
                  </svg>
                </NButton>
              </template>
              {{ `Sign out (${user.email})` }}
            </NTooltip>
          </template>

          <ThemeToggle />
        </div>
      </div>
    </AppHeader>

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

      <!-- One file: no listing, no toolbar, nothing about its surroundings. -->
      <SharedFileView
        v-else-if="isFileShare && (data as any)?.file"
        :token="token"
        :file="(data as any).file"
      />

      <template v-else-if="data">
        <div class="mb-5 flex flex-wrap items-center justify-between gap-4 select-none">
          <!-- Drop targets as well as links: dragging up the tree is how you
               move something out of where it is. -->
          <NBreadcrumb>
            <NBreadcrumbItem
              :class="{ 'is-crumb-target': isCrumbTarget(data.breadcrumbs[0]?.id ?? null) }"
              @click="navigateTo(`/s/${token}`)"
              @dragover="onCrumbDragOver($event, data.breadcrumbs[0]?.id ?? null)"
              @dragleave="crumbOver = null"
              @drop="onCrumbDrop($event, data.breadcrumbs[0]?.id ?? null)"
            >
              {{ data.breadcrumbs?.length || !data.isRoot ? 'Shared' : data.folder?.name }}
            </NBreadcrumbItem>
            <NBreadcrumbItem
              v-for="crumb in data.breadcrumbs.slice(1)"
              :key="crumb.id"
              :class="{ 'is-crumb-target': isCrumbTarget(crumb.id) }"
              @click="openFolder(crumb.id)"
              @dragover="onCrumbDragOver($event, crumb.id)"
              @dragleave="crumbOver = null"
              @drop="onCrumbDrop($event, crumb.id)"
            >
              {{ crumb.name }}
            </NBreadcrumbItem>
            <NBreadcrumbItem v-if="!data.isRoot">
              {{ data.folder?.name }}
            </NBreadcrumbItem>
          </NBreadcrumb>

          <!-- Same shape as the drive's toolbar: the menu on the left, the
               actions as icons against the right edge. -->
          <div class="flex min-w-0 items-center gap-2.5">
            <NTooltip :delay="400">
              <template #trigger>
                <NButton
                  size="small"
                  quaternary
                  aria-label="Folder actions"
                  @click="openBackgroundMenu($event)"
                >
                  <svg
                    viewBox="0 0 16 16"
                    width="16"
                    height="16"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <circle cx="8" cy="3" r="1.5" />
                    <circle cx="8" cy="8" r="1.5" />
                    <circle cx="8" cy="13" r="1.5" />
                  </svg>
                </NButton>
              </template>
              Folder actions
            </NTooltip>

            <div class="ml-auto flex items-center gap-2.5">
              <BrowserViewToggle />

              <NTooltip v-if="canUpload && !needsSignIn" :delay="400">
                <template #trigger>
                  <NButton size="small" aria-label="New folder" @click="showNewFolder = true">
                    <svg
                      viewBox="0 0 16 16"
                      width="15"
                      height="15"
                      fill="currentColor"
                      aria-hidden="true"
                    >
                      <path
                        d="M1.5 4A1.5 1.5 0 0 1 3 2.5h3.1L7.4 4H13A1.5 1.5 0 0 1 14.5 5.5v6A1.5 1.5 0 0 1 13 13H3a1.5 1.5 0 0 1-1.5-1.5z"
                        opacity=".35"
                      />
                      <path d="M8.75 6.5h-1.5v1.75H5.5v1.5h1.75v1.75h1.5V9.75h1.75v-1.5H8.75z" />
                    </svg>
                  </NButton>
                </template>
                New folder
              </NTooltip>

              <!-- Labelled for what it does: pressing "Upload" and landing on a
                   login page is worse than being told first. -->
              <NButton
                v-if="needsSignIn"
                size="small"
                type="primary"
                class="whitespace-nowrap"
                @click="goSignIn"
              >
                Sign in to upload
              </NButton>

              <NTooltip v-if="canUpload && !needsSignIn" :delay="400">
                <template #trigger>
                  <NButton size="small" type="primary" aria-label="Upload" @click="pickFiles">
                    <svg
                      viewBox="0 0 16 16"
                      width="15"
                      height="15"
                      fill="currentColor"
                      aria-hidden="true"
                    >
                      <path
                        d="M7.25 10.5V4.56L5.03 6.78 3.97 5.72 8 1.69l4.03 4.03-1.06 1.06-2.22-2.22v5.94z"
                      />
                      <path
                        d="M2.5 10.5v2h11v-2H15v2A1.5 1.5 0 0 1 13.5 14h-11A1.5 1.5 0 0 1 1 12.5v-2z"
                      />
                    </svg>
                  </NButton>
                </template>
                Upload
              </NTooltip>
            </div>
          </div>
        </div>

        <NEmpty
          v-if="!sortedFolders.length && !sortedFiles.length && !pendingUploads.length"
          :description="
            needsSignIn
              ? 'Nothing here yet — sign in to add files'
              : canUpload
                ? 'Nothing here yet — you can add files'
                : 'This folder is empty'
          "
          style="padding: 64px 0"
        >
          <template v-if="canUpload" #extra>
            <NButton size="small" @click="pickFiles">
              {{ needsSignIn ? 'Sign in' : 'Choose files' }}
            </NButton>
          </template>
        </NEmpty>

        <!--
          List view, the same table the drive renders: one header component and
          one row component, so the two views cannot drift apart.
        -->
        <div
          v-else-if="view === 'list'"
          class="overflow-x-auto [overscroll-behavior-x:contain] [-webkit-overflow-scrolling:touch]"
        >
          <div class="flex flex-col gap-0.5">
            <BrowserListHeader />
            <BrowserItemRow
              v-for="f in sortedFolders"
              :key="f.id"
              :item="f"
              kind="folder"
              @open="openFolder(f.id)"
              @contextmenu="openMenu($event, 'folder', f)"
              @dragstart="onDragStart($event, f, 'folder')"
              @dragend="drag.end()"
              @drop="onDropInto($event, f.id)"
            />
            <BrowserPendingRow v-for="u in pendingUploads" :key="u.id" :item="u" />
            <BrowserItemRow
              v-for="f in sortedFiles"
              :key="f.id"
              :item="f"
              kind="file"
              @open="openFile(f.id)"
              @contextmenu="openMenu($event, 'file', f)"
              @dragstart="onDragStart($event, f, 'file')"
              @dragend="drag.end()"
            />
          </div>
        </div>

        <template v-else>
          <section v-if="sortedFolders.length" class="mb-7">
            <NText depth="3" class="mb-2.5 block text-xs tracking-[0.04em] uppercase select-none">
              Folders
            </NText>
            <div class="browser-grid" :class="gridClass" :style="gridStyle">
              <BrowserFolderCard
                v-for="f in sortedFolders"
                :key="f.id"
                :folder="f"
                @open="openFolder(f.id)"
                @contextmenu="openMenu($event, 'folder', f)"
                @dragstart="onDragStart($event, f, 'folder')"
                @dragend="drag.end()"
                @drop="onDropInto($event, f.id)"
              />
            </div>
          </section>

          <section v-if="sortedFiles.length || pendingUploads.length" class="mb-7">
            <NText depth="3" class="mb-2.5 block text-xs tracking-[0.04em] uppercase select-none">
              Files
            </NText>
            <div class="browser-grid" :class="gridClass" :style="gridStyle">
              <BrowserPendingCard v-for="u in pendingUploads" :key="u.id" :item="u" />
              <BrowserFileCard
                v-for="f in sortedFiles"
                :key="f.id"
                :file="f"
                :thumb-src="`/api/share/${token}/files/${f.id}/url?variant=thumb`"
                @open="openFile(f.id)"
                @contextmenu="openMenu($event, 'file', f)"
                @dragstart="onDragStart($event, f, 'file')"
                @dragend="drag.end()"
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

    <AppNavDrawer v-model:show="menuOpen" :items="menuItems" :email="user?.email" />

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

<style scoped>
/*
 * A breadcrumb under a drag it would accept. Plain CSS: the class lands on a
 * naive-ui component root, where a utility would lose to its own unlayered
 * rules (PLAN §8.4b).
 */
.is-crumb-target {
  background: rgb(59 130 246 / 18%);
  border-radius: 6px;
  outline: 2px solid var(--color-brand);
  outline-offset: 1px;
}
</style>
