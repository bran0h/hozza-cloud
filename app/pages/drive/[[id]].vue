<script setup lang="ts">
import type { DropdownOption } from 'naive-ui'
import {
  NAlert,
  NBreadcrumb,
  NBreadcrumbItem,
  NButton,
  NDropdown,
  NEmpty,
  NInput,
  NModal,
  NText,
  NTooltip,
  useDialog,
  useMessage,
} from 'naive-ui'
import {
  GRID_COLUMN_CHOICES,
  SORT_LABELS,
  type SortKey,
  sortItems,
} from '~/composables/useDrivePrefs'
import type { SelectableItem } from '~/composables/useSelection'
import {
  type Collected,
  directoriesIn,
  entriesFromDrop,
  entriesFromInput,
} from '~/utils/directoryUpload'
import { FOLDER_COLORS, FOLDER_COLOR_KEYS } from '~~/shared/constants'
import type { FileRow, FolderRow } from '~~/shared/types'
/*
 * Imported by hand, not auto-imported.
 *
 * Nuxt names a component from its path and drops a repeated directory prefix
 * only when the name begins with that whole segment: `share/ShareModal` becomes
 * `ShareModal`, `share/SharedFile` becomes `ShareSharedFile`. Getting that wrong
 * is a runtime "failed to resolve component" that no build step catches, and it
 * has caught me three times in this directory. An explicit import has no rule to
 * get wrong — and needs no rescan when the file is new.
 */
import ShareFileModal from '~/components/share/FileModal.vue'

/** Sentence case for the menu; the palette keys are lowercase identifiers. */
const COLOR_LABELS: Record<string, string> = {
  red: 'Red',
  amber: 'Amber',
  green: 'Green',
  teal: 'Teal',
  blue: 'Blue',
  violet: 'Violet',
  pink: 'Pink',
  slate: 'Slate',
}

const route = useRoute()
const user = useSupabaseUser()
const message = useMessage()
const dialog = useDialog()
const { load: loadIcons } = useIcons()
const { refresh: refreshProfile } = useProfile()
const { sortKey, sortDir, view, columns, gridClass, gridStyle, toggleDir, setSort } =
  useDrivePrefs()
const { enqueue, enqueueTargeted, reportSkipped, items: uploads } = useUploader()

// No id in the URL means the caller's own root; the server resolves it so the
// client never has to know the root's id up front.
const folderKey = computed(() => (route.params.id as string) || 'root')

/*
 * Client-only and non-blocking, deliberately.
 *
 * Awaiting this in setup made Suspense hold the whole page until the request
 * finished — measured at ~675ms for /drive against ~6ms for the shell alone.
 * The listing is private, so there is nothing to gain from rendering it on the
 * server; the shell now paints immediately and the contents fill in behind a
 * skeleton.
 */
const { data, pending, error, refresh } = useFetch(() => `/api/folders/${folderKey.value}`, {
  key: () => `folder-${folderKey.value}`,
  watch: [folderKey],
  lazy: true,
  server: false,
})

/*
 * A non-admin has no drive of their own (§5.5), and /drive answered with a
 * virtual root that looked like an empty one. Their shared folders live on a
 * page of their own now, so send them there rather than showing them a drive
 * that is not theirs.
 */
watch(
  data,
  (listing) => {
    if (listing?.isVirtual) navigateTo('/shared', { replace: true })
  },
  { immediate: true },
)

// Icons resolve to a generic fallback until this lands, so it need not block.
onMounted(() => {
  void loadIcons()
})

useHead({ title: () => data.value?.folder.name ?? 'Drive' })

/*
 * A folder shared with you can be taken back while you are looking at it, and
 * an SSR-free listing fetched once would never say so. The probe is skipped for
 * folders you own — nobody can revoke those from under you — and for the
 * virtual "Shared with me" root, which is not a folder at all.
 */
const { lost: accessLost } = useAccessWatch({
  endpoint: () => {
    const id = data.value?.folder.id
    if (!id || data.value?.permission === 'owner') return null
    return `/api/folders/${id}/access`
  },
  permission: () => data.value?.permission ?? null,
  // Read downgraded to upload or back: the toolbar and menus are wrong until
  // the listing is re-read.
  onChanged: () => refresh(),
})

// The virtual "Shared with me" root is not a real folder, so nothing can be
// created or uploaded into it.
const canWrite = computed(
  () =>
    !data.value?.isVirtual &&
    (data.value?.permission === 'owner' || data.value?.permission === 'upload'),
)
const isOwner = computed(() => !data.value?.isVirtual && data.value?.permission === 'owner')
// Folders shared with you count as content. Without them a recipient whose own
// drive is empty gets "Drop files here to upload" and never sees what was
// shared with them — the shared section lives in this branch's v-else.
/** Whether the folder currently open is itself shared. */
const currentFolderShared = computed(() => ((data.value?.folder as any)?.shareCount ?? 0) > 0)

const isEmpty = computed(
  () =>
    !data.value?.folders.length &&
    !data.value?.files.length &&
    // A folder with files arriving is not empty. Without this the empty state
    // covered the placeholders for the very files being dropped into it.
    !pendingUploads.value.length,
)

// Folders always precede files, and each group is sorted independently — the
// alternative (one mixed list) makes a folder impossible to find once a
// directory has more than a screenful of files in it.
const sortedFolders = computed(() =>
  sortItems<FolderRow>((data.value?.folders ?? []) as FolderRow[], sortKey.value, sortDir.value),
)
const sortedFiles = computed(() =>
  sortItems<FileRow>((data.value?.files ?? []) as FileRow[], sortKey.value, sortDir.value),
)

// ── selection ───────────────────────────────────────────────────────────────
// Displayed order, so Shift-click extends across what the user actually sees.
const displayOrder = computed<SelectableItem[]>(() => [
  ...sortedFolders.value.map((f) => ({ id: f.id, kind: 'folder' as const })),
  ...sortedFiles.value.map((f) => ({ id: f.id, kind: 'file' as const })),
])
const selection = useSelection(displayOrder)

// A stale id from the previous folder would otherwise keep the toolbar showing
// actions for something no longer on screen.
watch(displayOrder, () => selection.prune())
watch(folderKey, () => selection.clear())

function onKeydown(e: KeyboardEvent) {
  const el = e.target as HTMLElement | null
  if (el && /^(INPUT|TEXTAREA)$/.test(el.tagName)) return
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
    e.preventDefault()
    selection.selectAll()
  } else if (e.key === 'Escape') {
    selection.clear()
  }
}
onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))

/**
 * A read-only member may select things but must not be offered rename or
 * delete; an upload member only for what they uploaded. The API refuses either
 * way — showing the buttons just invites a pointless error.
 */
const canModifySelection = computed(() => {
  if (!canWrite.value || selection.isEmpty.value || !data.value) return false
  if (isOwner.value) return true
  return (
    selection.fileIds.value.length === selection.count.value &&
    selection.fileIds.value.every((id) => {
      const f = data.value!.files.find((x: any) => x.id === id)
      return f?.owner_id === user.value?.id
    })
  )
})

const selectedFolder = computed(
  () => data.value?.folders.find((f: any) => f.id === selection.only.value) ?? null,
)

/*
 * "Share…" on something already shared invites you to share it twice. The
 * dialog has always managed existing shares as well as creating them; the label
 * just never said so.
 */
const selectedIsShared = computed(() => {
  const f: any = selectedFolder.value
  return Boolean(f && (f.share_links > 0 || f.share_people > 0))
})
const selectedFile = computed(
  () => data.value?.files.find((f: any) => f.id === selection.only.value) ?? null,
)

/** Columns in the list header, in render order. */
// ── navigation ──────────────────────────────────────────────────────────────
function openFolder(id: string) {
  navigateTo(`/drive/${id}`)
}

/*
 * Opening a file used to hand it to the browser in a new tab, which loses the
 * folder you were in and shows a bare presigned URL. It opens in place now, and
 * arrow keys walk the folder's files.
 */
const { remember, trailFor, ownerLabelFor } = useFolderTrail()

// Every listing teaches us a little more of the tree.
watch(data, (listing) => {
  if (listing) remember(listing)
})

/** Set by the API only when this drive is not the caller's own. */
const belongsTo = computed(() => (data.value?.folder as any)?.belongsTo ?? null)

/*
 * The first breadcrumb is the root of *this* drive, which is not always mine.
 *
 * It used to link to /drive unconditionally, so an admin three folders deep in
 * someone else's drive clicked the root and landed in their own — losing the
 * account they were looking at with no way back except the admin list.
 */
const driveRootId = computed(() => {
  if (!data.value || data.value.isVirtual) return null
  return data.value.breadcrumbs[0]?.id ?? data.value.folder.id ?? null
})

const rootCrumbLabel = computed(() => {
  if (data.value?.isVirtual) return 'Shared with me'
  const owner = belongsTo.value
  if (owner) return `${owner.name || owner.email || 'Another account'}`
  return 'My Drive'
})

interface Crumb {
  /** null means "my own drive root", which is a route rather than a folder id. */
  id: string | null
  name: string
}

/*
 * One list, from either the response or memory.
 *
 * While a folder is loading there is no response to build from, and the trail
 * used to fall back to the single word "My Drive" — so every click flattened
 * the breadcrumb for as long as the request took.
 */
const crumbs = computed<Crumb[]>(() => {
  const d = data.value

  if (d) {
    const list: Crumb[] = [
      { id: belongsTo.value ? driveRootId.value : null, name: rootCrumbLabel.value },
    ]
    for (const crumb of (d.breadcrumbs ?? []).slice(1))
      list.push({ id: crumb.id, name: crumb.name })
    if (!d.isRoot) list.push({ id: d.folder.id, name: d.folder.name })
    return list
  }

  const guess = trailFor(folderKey.value)
  if (!guess) return [{ id: null, name: 'My Drive' }]

  const owner = ownerLabelFor(folderKey.value)
  const [root, ...rest] = guess
  return [
    { id: owner ? root!.id : null, name: owner ?? 'My Drive' },
    ...rest.map((c) => ({ id: c.id, name: c.name })),
  ]
})

function openCrumb(crumb: Crumb) {
  return crumb.id ? openFolder(crumb.id) : navigateTo('/drive')
}

/*
 * Breadcrumbs as drop targets — dragging up the tree is how you move something
 * out of where it is, and the alternative was navigating away first and losing
 * the selection on the way.
 *
 * `null` is my own drive root, which has no folder id until the listing arrives;
 * driveRootId supplies it.
 */
const crumbOver = ref<string | null>(null)

function crumbTarget(crumb: Crumb): string | null {
  return crumb.id ?? driveRootId.value ?? null
}

/*
 * Both sides must be a real id.
 *
 * `crumbOver` is null when nothing is being dragged, and before the listing
 * arrives `crumbTarget()` is null too — so `crumbOver === crumbTarget(crumb)`
 * was `null === null` on every first load, and "My Drive" rendered highlighted
 * as though something were hovering over it.
 */
function isCrumbTarget(crumb: Crumb): boolean {
  const target = crumbTarget(crumb)
  return target !== null && crumbOver.value === target
}

function onCrumbDragOver(e: DragEvent, crumb: Crumb) {
  const target = crumbTarget(crumb)
  if (!target || !isInternalDrag(e) || !drag.canDropInto(target)) return
  // The last crumb is the folder already being viewed; dropping there is a
  // no-op the server would report as "already there".
  if (target === data.value?.folder.id) return

  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  crumbOver.value = target
}

async function onCrumbDrop(e: DragEvent, crumb: Crumb) {
  crumbOver.value = null
  const target = crumbTarget(crumb)
  if (!target || !isInternalDrag(e)) return

  e.preventDefault()
  e.stopPropagation()
  await onDropInto(e, target)
}

const viewerIndex = ref<number | null>(null)

// Only the files the viewer can actually step through: a pending upload has no
// object behind it yet.
const viewableFiles = computed(() =>
  (sortedFiles.value ?? []).filter((f: any) => f.status === 'ready'),
)

function openFile(id: string) {
  const at = viewableFiles.value.findIndex((f: any) => f.id === id)
  if (at === -1) {
    // Not viewable (still uploading) — fall back to the old behaviour rather
    // than opening an empty viewer.
    window.open(`/api/files/${id}/url`, '_blank', 'noopener')
    return
  }
  viewerIndex.value = at
}

function fileSrc(file: { id: string }, opts?: { download?: boolean }) {
  return `/api/files/${file.id}/url${opts?.download ? '?download=1' : ''}`
}

// ── upload ──────────────────────────────────────────────────────────────────
const fileInput = ref<HTMLInputElement>()
const folderInput = ref<HTMLInputElement>()
const dragging = ref(false)
const preparing = ref(false)
let dragDepth = 0

function pickFiles() {
  fileInput.value?.click()
}

function pickFolder() {
  folderInput.value?.click()
}

function onPicked(e: Event) {
  const input = e.target as HTMLInputElement
  if (input.files?.length && data.value) enqueue(input.files, data.value.folder.id)
  input.value = ''
}

function onFolderPicked(e: Event) {
  const input = e.target as HTMLInputElement
  if (input.files?.length) void startUpload(entriesFromInput(input.files))
  input.value = ''
}

/** The tree endpoint takes 500 paths at a time; a photo library has more. */
const TREE_BATCH = 500

async function onDrop(e: DragEvent) {
  dragDepth = 0
  dragging.value = false

  /*
   * An in-app drag is a move, not an upload.
   *
   * Without this a file dragged from one folder to another looked exactly like
   * a file dragged in from the desktop, and dropping something you already had
   * uploaded a second copy of it.
   */
  if (isInternalDrag(e)) return

  if (!canWrite.value || !data.value || !e.dataTransfer) return
  // Reading the dropped items is async, and the DataTransfer is neutered once
  // the handler yields — so collect before any await that is not this one.
  void startUpload(await entriesFromDrop(e.dataTransfer))
}

/**
 * Recreates any directory structure the entries carry, then queues each file
 * into the folder it belongs in.
 *
 * Anything the read discarded goes into the uploader's problem list rather than
 * a toast that disappears: a folder upload can skip thirty files for six
 * different reasons, and "30 skipped" on its own is not something you can act
 * on.
 */
async function startUpload({ entries, skipped }: Collected, into?: string) {
  reportSkipped(skipped)
  if (!entries.length || !data.value) {
    if (skipped.length) message.warning('Nothing could be uploaded — see the upload report')
    return
  }
  // `into` is a folder that was dropped on; otherwise the one being viewed.
  const target = into ?? data.value.folder.id
  const dirs = directoriesIn(entries)

  if (!dirs.length) {
    enqueueTargeted(entries.map((en) => ({ file: en.file, folderId: target })))
    return
  }

  preparing.value = true
  try {
    /*
     * One call per 500 folders rather than one per folder — a photo library is
     * hundreds of directories, and doing it incrementally would be that many
     * round trips before a byte moves. Batched because the endpoint caps a
     * single call at 500 paths, and a library over that limit used to fail the
     * whole upload with a validation error. Sequential and shallowest-first, so
     * a parent is always created before its children.
     */
    const ordered = [...dirs].sort((a, b) => a.split('/').length - b.split('/').length)
    const map: Record<string, string> = {}
    for (let i = 0; i < ordered.length; i += TREE_BATCH) {
      const batch = ordered.slice(i, i + TREE_BATCH)
      Object.assign(
        map,
        await $fetch<Record<string, string>>(`/api/folders/${target}/tree`, {
          method: 'POST',
          body: { paths: batch },
        }),
      )
    }

    const targets: Array<{ file: File; folderId: string }> = []
    const unplaced: Array<{ path: string; reason: string }> = []
    for (const en of entries) {
      const folderId = en.path ? map[en.path] : target
      if (folderId) targets.push({ file: en.file, folderId })
      else
        unplaced.push({
          path: `${en.path}/${en.file.name}`,
          reason: 'Its folder could not be created',
        })
    }

    reportSkipped(unplaced, 'folder')
    if (unplaced.length) {
      message.warning(`${unplaced.length} file(s) were skipped — see the upload report.`)
    }

    enqueueTargeted(targets)
    await refresh()
  } catch (err: any) {
    message.error(err?.data?.message ?? 'Could not create the folder structure')
  } finally {
    preparing.value = false
  }
}

// dragenter/dragleave fire for every child element, so count depth rather than
// toggling on each event — otherwise the overlay flickers as the cursor moves.
function onDragEnter(e: DragEvent) {
  // No "drop files to upload" overlay for a drag that came from inside.
  if (isInternalDrag(e) || !canWrite.value) return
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

/*
 * Uploads in progress, as placeholders in this folder's listing.
 *
 * Only this folder's: a folder upload spreads files across a whole tree, and
 * showing a file queued for somewhere else would be a lie about where it is
 * going.
 */
const pendingUploads = computed(() => {
  const id = data.value?.folder.id
  if (!id) return []
  return uploads.value.filter(
    (u) =>
      u.folderId === id && u.state !== 'done' && u.state !== 'cancelled' && u.state !== 'error',
  )
})

/*
 * A finished upload is spliced into the listing we already have.
 *
 * Refreshing instead meant a fifty-file drop refetched the folder fifty times,
 * and the grid re-sorted under the cursor on each one. The server hands back
 * the row it wrote, so there is nothing to ask for.
 */
watch(
  () => uploads.value.filter((u) => u.state === 'done').length,
  (now, before) => {
    if (now <= before || !data.value) return

    const listing = data.value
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

/*
 * Usage is re-read when the queue drains, not per file.
 *
 * Fifty uploads meant fifty requests for the same number, and the meter can
 * only be wrong by the size of what is still in flight — which is exactly what
 * the queue itself is showing.
 */
const uploadsInFlight = computed(
  () =>
    uploads.value.filter(
      (u) => u.state !== 'done' && u.state !== 'error' && u.state !== 'cancelled',
    ).length,
)

watch(uploadsInFlight, (now, before) => {
  if (before > 0 && now === 0) void refreshProfile()
})

/** Repaints the selected folder, or clears the accent for 'none'. */
async function recolour(value: string) {
  const folder = selectedFolder.value
  if (!folder) return
  // The submenu stays open, so a second colour can be clicked mid-request.
  if (mutating.value) return

  mutating.value = true

  const color = value === 'none' ? null : value
  try {
    await $fetch(`/api/folders/${folder.id}`, { method: 'PATCH', body: { color } })
    await refresh()
  } catch (e: any) {
    message.error(e?.data?.message ?? 'Could not change the colour')
  } finally {
    mutating.value = false
  }
}

/**
 * True while a change is being written.
 *
 * One flag for the actions reached from the context menu — rename, recolour,
 * move — because they are mutually exclusive in practice and every one of them
 * ends in a refresh() that would race the others.
 */
const mutating = ref(false)

/*
 * Cut and paste, which is a move said differently.
 *
 * Held in page state rather than the system clipboard: the ids mean nothing to
 * any other application, and reading the clipboard needs a permission prompt
 * for no gain.
 */
const clipboard = ref<{ folderIds: string[]; fileIds: string[] } | null>(null)

function cutSelection() {
  const targets = moveTargets()
  if (!targets.folderIds.length && !targets.fileIds.length) return
  clipboard.value = targets
  const n = targets.folderIds.length + targets.fileIds.length
  message.info(`${n} item${n === 1 ? '' : 's'} ready to move — paste in another folder`)
}

async function pasteSelection() {
  const cut = clipboard.value
  const target = data.value?.folder.id
  if (!cut || !target) return

  clipboard.value = null
  await runMove({ ...cut, targetFolderId: target })
}

// ── move ────────────────────────────────────────────────────────────────────
const drag = useItemDrag()
const showMove = ref(false)

/** What a move should act on: the selection, or the item under the pointer. */
function moveTargets(only?: string) {
  const ids = new Set(only ? [only] : selection.ids.value)
  // Split by kind, because folders and files move through different columns.
  const folderIds = (data.value?.folders ?? [])
    .filter((f: any) => ids.has(f.id))
    .map((f: any) => f.id)
  const fileIds = (data.value?.files ?? []).filter((f: any) => ids.has(f.id)).map((f: any) => f.id)
  return { folderIds, fileIds }
}

const moveSelection = ref<{ folderIds: string[]; fileIds: string[] }>({
  folderIds: [],
  fileIds: [],
})

function openMove(only?: string) {
  moveSelection.value = moveTargets(only)
  if (!moveSelection.value.folderIds.length && !moveSelection.value.fileIds.length) return
  showMove.value = true
}

function onDragStart(e: DragEvent, id: string) {
  /*
   * Dragging something inside a multi-selection moves the whole selection;
   * dragging something outside it moves just that item — and clears the
   * selection, so the highlight cannot disagree with what is about to move.
   */
  if (!selection.has(id)) selection.clear()
  const targets = selection.has(id) ? moveTargets() : moveTargets(id)
  drag.start(e, targets)
}

/**
 * Files dragged from the desktop onto a folder.
 *
 * Dropping *on* something means "into that thing" everywhere else, and the
 * alternative was silently uploading to whatever folder happened to be open.
 */
async function onFilesDroppedInto(e: DragEvent, targetFolderId: string) {
  dragging.value = false
  if (!canWrite.value || !e.dataTransfer) return

  // The DataTransfer is neutered once the handler yields, so read it first.
  const collected = await entriesFromDrop(e.dataTransfer)
  if (!collected.entries.length && !collected.skipped.length) return

  void startUpload(collected, targetFolderId)
}

async function onDropInto(e: DragEvent, targetFolderId: string) {
  const payload = drag.read(e)
  drag.end()
  if (!payload || (!payload.fileIds.length && !payload.folderIds.length)) return

  await runMove({ ...payload, targetFolderId })
}

/** The parent of the folder being viewed, or null at a drive root. */
const parentFolderId = computed(() => {
  const d = data.value
  if (!d || d.isVirtual || d.isRoot) return null
  return d.folder.parentId ?? null
})

async function moveToParent(only?: string) {
  const target = parentFolderId.value
  if (!target) return
  await runMove({ ...moveTargets(only), targetFolderId: target })
}

async function runMove(body: { folderIds: string[]; fileIds: string[]; targetFolderId: string }) {
  if (!body.folderIds.length && !body.fileIds.length) return
  // A second drop mid-request would move the same rows twice — harmless in the
  // database, confusing on screen, and a wasted round trip.
  if (mutating.value) return
  mutating.value = true
  try {
    const res = await $fetch<{ moved: number; skipped: Array<{ name?: string; reason: string }> }>(
      '/api/items/move',
      { method: 'POST', body },
    )
    selection.clear()
    await refresh()
    reportMove(res)
  } catch (e: any) {
    message.error(e?.data?.message ?? 'Could not move')
  } finally {
    mutating.value = false
  }
}

async function onMoved(res: { moved: number; skipped: Array<{ name?: string; reason: string }> }) {
  selection.clear()
  await refresh()
  reportMove(res)
}

/** Says what happened, including the part that did not. */
function reportMove(res: { moved: number; skipped: Array<{ name?: string; reason: string }> }) {
  const { moved, skipped } = res
  if (moved && !skipped.length) {
    message.success(`Moved ${moved} ${moved === 1 ? 'item' : 'items'}`)
    return
  }
  if (!moved && skipped.length === 1) {
    message.warning(`${skipped[0]!.name ?? 'That item'} — ${skipped[0]!.reason}`)
    return
  }
  if (moved) message.warning(`Moved ${moved}; ${skipped.length} skipped`)
  else message.warning(`Nothing moved — ${skipped[0]?.reason ?? 'not allowed'}`)
}

/*
 * The keys anyone tries first. Deliberately inert while a dialog, the viewer or
 * the search overlay is open: Escape belongs to whatever is on top, and Delete
 * over a modal is not a request to throw files away.
 */
useDriveShortcuts({
  enabled: () =>
    !showMove.value &&
    !showNewFolder.value &&
    !showShare.value &&
    !showDetails.value &&
    viewerIndex.value === null &&
    !renaming.value,
  selectAll: () => selection.selectAll(),
  clearSelection: () => selection.clear(),
  trash: () => {
    if (canModifySelection.value) confirmDelete()
  },
  rename: () => {
    if (canModifySelection.value && selection.count.value === 1) startRename()
  },
  open: () => {
    const id = selection.only.value
    if (!id) return
    if (data.value?.folders.some((f: any) => f.id === id)) openFolder(id)
    else openFile(id)
  },
  cut: () => {
    if (canModifySelection.value) cutSelection()
  },
  paste: () => void pasteSelection(),
})

// ── new folder ──────────────────────────────────────────────────────────────
const showNewFolder = ref(false)

async function onFolderCreated() {
  await refresh()
}

// ── details ─────────────────────────────────────────────────────────────────
const showDetails = ref(false)
const detailsTarget = ref<{ id: string; kind: 'folder' | 'file' } | null>(null)

function openDetails() {
  const id = selection.only.value
  if (!id) return
  detailsTarget.value = { id, kind: selectedFolder.value ? 'folder' : 'file' }
  showDetails.value = true
}

// ── sharing ─────────────────────────────────────────────────────────────────
const showShare = ref(false)
const shareTarget = ref<{ id: string; name: string; kind?: 'folder' | 'file' } | null>(null)

// The share badge and the menu wording both come from the listing, so closing
// the dialog has to re-read it — otherwise a folder you just stopped sharing
// keeps its badge until the next navigation.
watch(showShare, (open) => {
  if (!open) refresh()
})

function openShare(target?: { id: string; name: string; kind?: 'folder' | 'file' }) {
  /*
   * A selected file, a selected subfolder, or the folder you are looking at —
   * in that order, because a selection is more specific than the page.
   */
  shareTarget.value =
    target ??
    (selectedFile.value
      ? { id: selectedFile.value.id, name: selectedFile.value.name, kind: 'file' as const }
      : null) ??
    (selectedFolder.value
      ? { id: selectedFolder.value.id, name: selectedFolder.value.name }
      : null) ??
    (data.value ? { id: data.value.folder.id, name: data.value.folder.name } : null)
  if (shareTarget.value) showShare.value = true
}

// ── context menu ────────────────────────────────────────────────────────────
const menu = reactive({ show: false, x: 0, y: 0, origin: 'background' as 'background' | 'toolbar' })

function openContextMenu(
  e: MouseEvent,
  id?: string,
  origin: 'background' | 'toolbar' = 'background',
) {
  menu.origin = origin
  if (id) {
    // Keeps an existing multi-selection when the target is part of it.
    selection.handleContextMenu(id)
  } else {
    // Cards stop propagation, but guard here too: a bubbled event would clear
    // the selection and swap the item menu for the background one.
    if ((e.target as HTMLElement | null)?.closest('[data-browser-item]')) return
    selection.clear()
  }

  menu.show = false
  menu.x = e.clientX
  menu.y = e.clientY
  // Re-show next tick, otherwise naive-ui keeps the previous position when the
  // menu is already open and you right-click something else.
  nextTick(() => {
    menu.show = true
  })
}

const menuOptions = computed<DropdownOption[]>(() => {
  const n = selection.count.value

  // Background click: acts on the folder you are looking at. Sorting lives
  // here because grid view has no column headers to click, and the toolbar is
  // deliberately kept to upload / new folder / view.
  if (!n) {
    /*
     * Opened from the toolbar, the entries that are already buttons an inch
     * away — upload, new folder, the view toggle — are just noise. Only the
     * things with no other affordance are listed.
     */
    const fromToolbar = menu.origin === 'toolbar'

    return [
      ...(canWrite.value && !fromToolbar
        ? [
            { label: 'Upload files', key: 'upload' },
            { label: 'Upload folder', key: 'upload-folder' },
            { label: 'New folder', key: 'new-folder' },
          ]
        : []),
      ...(data.value && !data.value.isVirtual && !isEmpty.value
        ? [{ label: 'Download this folder as zip', key: 'zip' }]
        : []),
      ...(isOwner.value
        ? [
            {
              label: currentFolderShared.value ? 'Manage sharing…' : 'Share this folder…',
              key: 'share',
            },
          ]
        : []),
      ...((canWrite.value && !fromToolbar) || isOwner.value
        ? [{ type: 'divider', key: 'd0' }]
        : []),
      {
        label: `Sort by ${SORT_LABELS[sortKey.value].toLowerCase()}`,
        key: 'sort',
        children: [
          ...(Object.keys(SORT_LABELS) as SortKey[]).map((k) => ({
            label: k === sortKey.value ? `${SORT_LABELS[k]} ✓` : SORT_LABELS[k],
            key: `sort:${k}`,
          })),
          { type: 'divider', key: 'd-sort' },
          {
            label: sortDir.value === 'asc' ? 'Descending' : 'Ascending',
            key: 'sort-reverse',
          },
        ],
      },
      // Only meaningful in grid view, and only where there is width to divide.
      ...(view.value === 'grid'
        ? [
            {
              label: `Grid columns: ${columns.value === 'auto' ? 'automatic' : columns.value}`,
              key: 'columns',
              children: GRID_COLUMN_CHOICES.map((choice) => ({
                label:
                  (choice === 'auto' ? 'Automatic' : `${choice} column${choice === 1 ? '' : 's'}`) +
                  (columns.value === choice ? ' ✓' : ''),
                key: `columns:${choice}`,
              })),
            },
          ]
        : []),
      // The grid/list toggle sits beside the button that opened this.
      ...(fromToolbar
        ? []
        : [
            {
              label: view.value === 'grid' ? 'Switch to list view' : 'Switch to grid view',
              key: 'toggle-view',
            },
          ]),
    ]
  }

  const options: DropdownOption[] = []
  if (n === 1) {
    options.push({ label: 'Open', key: 'open' })
    if (selectedFile.value) options.push({ label: 'Download', key: 'download' })
    options.push({ label: 'Details…', key: 'details' })
  } else {
    /*
     * One archive rather than one download per file. The per-file route is kept
     * as a second entry: a browser that has been told to allow multiple
     * downloads handles two or three files fine, and it needs no server round
     * trip through a zip.
     */
    options.push({ label: `Download ${n} items as zip`, key: 'zip-selection' })

    const files = selection.fileIds.value.length
    if (files)
      options.push({
        label: `Download ${files} file${files === 1 ? '' : 's'} separately`,
        key: 'download',
      })
  }
  if (n === 1 && selectedFolder.value) {
    options.push({ label: 'Download as zip', key: 'zip' })
  }

  /*
   * Colour as a submenu rather than another dialog: it is a one-click change,
   * and every other folder action already lives in this menu.
   */
  if (canModifySelection.value && n === 1 && selectedFolder.value) {
    const current = (selectedFolder.value as any).color ?? null
    options.push({
      label: 'Colour',
      key: 'color',
      children: [
        {
          label: current === null ? 'No colour ✓' : 'No colour',
          key: 'color:none',
        },
        ...FOLDER_COLOR_KEYS.map((key) => ({
          label: current === key ? `${COLOR_LABELS[key]} ✓` : COLOR_LABELS[key],
          key: `color:${key}`,
          // A dot in the actual colour, so the names are not the only cue.
          icon: () =>
            h('span', {
              style: {
                display: 'inline-block',
                width: '10px',
                height: '10px',
                borderRadius: '999px',
                backgroundColor: FOLDER_COLORS[key],
              },
            }),
        })),
      ],
    })
  }
  if (isOwner.value && n === 1 && selectedFolder.value) {
    options.push({
      label: selectedIsShared.value ? 'Manage sharing…' : 'Share…',
      key: 'share',
    })
  }
  // A single file can be shared by link, without making a folder for it first.
  if (isOwner.value && n === 1 && selectedFile.value) {
    options.push({ label: 'Get a link…', key: 'share' })
  }
  if (canModifySelection.value) {
    if (options.length) options.push({ type: 'divider', key: 'd1' })
    if (n === 1) options.push({ label: 'Rename', key: 'rename' })

    options.push({ label: n === 1 ? 'Move to…' : `Move ${n} items to…`, key: 'move' })

    /*
     * Only when there is somewhere to go: at a drive root there is no parent,
     * and offering "move up" from there would be an action that cannot work.
     */
    if (parentFolderId.value) {
      options.push({ label: 'Move up one folder', key: 'move-up' })
    }

    options.push({
      label: n === 1 ? 'Move to trash' : `Move ${n} items to trash`,
      key: 'delete',
    })
  }
  return options.length ? options : [{ label: 'Nothing to do', key: 'noop', disabled: true }]
})

function onMenuSelect(key: string) {
  menu.show = false
  switch (key) {
    case 'open':
      if (selectedFolder.value) openFolder(selectedFolder.value.id)
      else if (selection.only.value) openFile(selection.only.value)
      break
    case 'download':
      downloadSelection()
      break
    case 'details':
      openDetails()
      break
    case 'share':
      openShare()
      break
    case 'rename':
      startRename()
      break
    case 'delete':
      confirmDelete()
      break
    case 'upload':
      pickFiles()
      break
    case 'upload-folder':
      pickFolder()
      break
    case 'new-folder':
      showNewFolder.value = true
      break
    case 'sort-reverse':
      toggleDir()
      break
    case 'toggle-view':
      view.value = view.value === 'grid' ? 'list' : 'grid'
      break
    case 'zip':
      downloadZip()
      break
    case 'zip-selection':
      downloadSelectionZip()
      break
    case 'move':
      openMove()
      break
    case 'move-up':
      void moveToParent()
      break
    default:
      // `sort:<key>` and `color:<key>` from the submenus.
      if (key.startsWith('sort:')) setSort(key.slice(5) as SortKey)
      else if (key.startsWith('color:')) void recolour(key.slice(6))
      else if (key.startsWith('columns:')) {
        const choice = key.slice(8)
        // The setter clamps, so a hand-typed value cannot produce a broken grid.
        columns.value = choice === 'auto' ? 'auto' : Number(choice)
      }
  }
}

// ── bulk actions ────────────────────────────────────────────────────────────
/*
 * A whole folder in one file, instead of a popup per file.
 *
 * A plain navigation, not a fetch: the archive is streamed and built as it
 * goes, and pulling it through JavaScript would mean holding all of it in
 * memory before saving anything.
 */
function downloadZip() {
  const id = selection.only.value ?? data.value?.folder.id
  if (!id) return
  window.location.href = `/api/folders/${id}/zip`
}

/**
 * The whole selection — files, folders, or a mix — as one archive.
 *
 * A navigation rather than a fetch, for the same reason as the folder route: the
 * archive is streamed as it is built, and pulling it through JavaScript would
 * mean holding all of it in memory before saving anything.
 */
function downloadSelectionZip() {
  const { folderIds, fileIds } = moveTargets()
  if (!folderIds.length && !fileIds.length) return

  const query = new URLSearchParams()
  if (fileIds.length) query.set('files', fileIds.join(','))
  if (folderIds.length) query.set('folders', folderIds.join(','))
  window.location.href = `/api/download/zip?${query}`
}

function downloadSelection() {
  const ids = selection.fileIds.value
  if (!ids.length) return
  if (ids.length > 1) {
    message.info(`Starting ${ids.length} downloads — your browser may ask to allow them.`)
  }
  // Stagger the window.open calls: fired in a tight loop most browsers treat
  // everything after the first as a blocked popup.
  ids.forEach((id, i) => {
    setTimeout(() => window.open(`/api/files/${id}/url?download=1`, '_blank', 'noopener'), i * 250)
  })
}

// ── rename / delete ─────────────────────────────────────────────────────────
const renaming = ref<{
  kind: 'file' | 'folder'
  id: string
  name: string
} | null>(null)

function startRename() {
  if (selectedFolder.value) {
    renaming.value = {
      kind: 'folder',
      id: selectedFolder.value.id,
      name: selectedFolder.value.name,
    }
  } else if (selectedFile.value) {
    renaming.value = {
      kind: 'file',
      id: selectedFile.value.id,
      name: selectedFile.value.name,
    }
  }
}

async function commitRename() {
  if (!renaming.value?.name.trim()) return
  // Enter fires on keydown and the field also commits on blur, so the same
  // rename could be sent twice from one interaction.
  if (mutating.value) return

  const { kind, id, name } = renaming.value
  mutating.value = true
  try {
    await $fetch(`/api/${kind === 'file' ? 'files' : 'folders'}/${id}`, {
      method: 'PATCH',
      body: { name: name.trim() },
    })
    renaming.value = null
    await refresh()
  } catch (e: any) {
    message.error(e?.data?.message ?? 'Rename failed')
  } finally {
    mutating.value = false
  }
}

function confirmDelete() {
  const n = selection.count.value
  if (!n) return

  const label =
    n === 1 ? `"${selectedFolder.value?.name ?? selectedFile.value?.name}"` : `${n} items`
  const warnsAboutContents = selection.folderIds.value.length > 0

  /*
   * `d.loading` while the request runs.
   *
   * naive-ui awaits the handler and only then closes the dialog, but it leaves
   * the button enabled meanwhile — so the dialog sat there for the length of the
   * request and every further click fired another delete. `loading` both spins
   * the button and disables it.
   */
  const d = dialog.warning({
    title: 'Move to trash?',
    content: warnsAboutContents
      ? `${label} will be moved to the trash, along with everything inside any selected folders.`
      : `${label} will be moved to the trash.`,
    positiveText: 'Move to trash',
    negativeText: 'Cancel',
    onPositiveClick: async () => {
      d.loading = true
      try {
        const res = await $fetch<{ skipped: Array<{ reason: string }> }>('/api/items/delete', {
          method: 'POST',
          body: {
            folderIds: selection.folderIds.value,
            fileIds: selection.fileIds.value,
          },
        })
        if (res.skipped.length) {
          message.warning(`${res.skipped.length} item(s) could not be deleted`)
        }
        selection.clear()
        await refresh()
      } catch (e: any) {
        message.error(e?.data?.message ?? 'Delete failed')
      } finally {
        d.loading = false
      }
    },
  })
}
</script>

<template>
  <div
    class="relative min-h-[calc(100vh-104px)]"
    :aria-busy="pending"
    @dragenter.prevent="onDragEnter"
    @dragleave.prevent="onDragLeave"
    @dragover.prevent
    @drop.prevent="onDrop"
    @contextmenu.prevent="openContextMenu($event)"
  >
    <!--
      An admin resolves to 'owner' on every folder, so this page can just as
      easily be someone else's drive. Saying so is the difference between
      "browsing an account" and renaming a stranger's files by accident.
    -->
    <NAlert
      v-if="belongsTo"
      type="warning"
      :bordered="false"
      class="mb-4"
      :title="`You are viewing ${belongsTo.name || belongsTo.email || 'another account'}'s files`"
    >
      <div class="flex flex-wrap items-center gap-3 text-xs">
        <span>Anything you change here changes their drive. This visit is in the audit log.</span>
        <NButton size="tiny" secondary @click="navigateTo('/drive')"> Back to my drive </NButton>
      </div>
    </NAlert>

    <div v-if="error" class="grid place-items-center py-16">
      <NEmpty :description="(error as any)?.data?.message ?? 'Could not open this folder'" />
    </div>

    <template v-else>
      <div
        class="mb-5 flex flex-wrap items-center justify-between gap-4 max-[760px]:flex-col max-[760px]:items-stretch max-[760px]:gap-2.5"
      >
        <NBreadcrumb>
          <NBreadcrumbItem
            v-for="(crumb, i) in crumbs"
            :key="crumb.id ?? `root-${i}`"
            :class="{ 'is-crumb-target': isCrumbTarget(crumb) }"
            @click="openCrumb(crumb)"
            @dragover="onCrumbDragOver($event, crumb)"
            @dragleave="crumbOver = null"
            @drop="onCrumbDrop($event, crumb)"
          >
            {{ crumb.name }}
          </NBreadcrumbItem>
        </NBreadcrumb>

        <!--
          A plain flex row rather than NSpace: the actions need to sit against
          the right edge on mobile (where the toolbar is a row of its own under
          the breadcrumb), and NSpace sets its own justification as an inline
          style that no utility can override (PLAN §8.4b).

          The kebab stays on the left, everything else is pushed right by the
          `ml-auto` on the group below.
        -->
        <div class="flex min-w-0 items-center gap-2.5">
          <!-- Touch has no right-click, so the background menu (sort, view,
               share this folder) needs a control of its own. -->
          <NTooltip :delay="400">
            <template #trigger>
              <NButton
                size="small"
                quaternary
                aria-label="Folder actions"
                @click="openContextMenu($event, undefined, 'toolbar')"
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

          <!-- Right-aligned as one group, so the spacing between the actions
               is unaffected by where the row's free space is. -->
          <div class="ml-auto flex items-center gap-2.5">
            <BrowserViewToggle />

            <NTooltip v-if="canWrite" :delay="400">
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

            <NDropdown
              v-if="canWrite"
              trigger="click"
              :options="[
                { label: 'Files…', key: 'files' },
                { label: 'Folder…', key: 'folder' },
              ]"
              @select="(k: string) => (k === 'folder' ? pickFolder() : pickFiles())"
            >
              <NButton
                size="small"
                type="primary"
                :loading="preparing"
                aria-label="Upload"
                title="Upload files or a folder"
              >
                <svg
                  v-if="!preparing"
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
            </NDropdown>
          </div>
        </div>
      </div>

      <!-- First load only. During a refresh the existing content stays put and
           dims; replacing it is more disruptive than the wait it reports. -->
      <BrowserSkeleton v-if="!data" :view="view" />

      <div v-else-if="isEmpty" class="grid place-items-center py-16">
        <NEmpty :description="canWrite ? 'Drop files here to upload' : 'This folder is empty'">
          <template v-if="canWrite" #extra>
            <NButton size="small" @click="pickFiles"> Choose files </NButton>
          </template>
        </NEmpty>
      </div>

      <template v-else>
        <!-- Grid -->
        <template v-if="view === 'grid'">
          <section v-if="sortedFolders.length" class="mb-7 max-[760px]:mb-5">
            <NText depth="3" class="mb-2.5 block text-xs tracking-[0.04em] uppercase select-none">
              Folders
            </NText>
            <div class="browser-grid" :class="gridClass" :style="gridStyle">
              <BrowserFolderCard
                v-for="f in sortedFolders"
                :key="f.id"
                :folder="f"
                :selected="selection.has(f.id)"
                @select="selection.handleClick(f.id, $event)"
                @open="openFolder(f.id)"
                @contextmenu="openContextMenu($event, f.id)"
                @dragstart="onDragStart($event, f.id)"
                @dragend="drag.end()"
                @drop="onDropInto($event, f.id)"
                @drop-files="onFilesDroppedInto($event, f.id)"
              />
            </div>
          </section>

          <section v-if="sortedFiles.length || pendingUploads.length" class="mb-7 max-[760px]:mb-5">
            <NText depth="3" class="mb-2.5 block text-xs tracking-[0.04em] uppercase select-none">
              Files
            </NText>
            <div class="browser-grid" :class="gridClass" :style="gridStyle">
              <!-- Placeholders first: what is arriving is what you are watching. -->
              <BrowserPendingCard v-for="u in pendingUploads" :key="u.id" :item="u" />
              <BrowserFileCard
                v-for="f in sortedFiles"
                :key="f.id"
                :file="f"
                :selected="selection.has(f.id)"
                @dragstart="onDragStart($event, f.id)"
                @dragend="drag.end()"
                @select="selection.handleClick(f.id, $event)"
                @open="openFile(f.id)"
                @contextmenu="openContextMenu($event, f.id)"
              />
            </div>
          </section>
        </template>

        <!-- List -->
        <div
          v-else
          class="overflow-x-auto [overscroll-behavior-x:contain] [-webkit-overflow-scrolling:touch]"
        >
          <div class="flex flex-col gap-0.5">
            <BrowserListHeader />

            <BrowserItemRow
              v-for="f in sortedFolders"
              :key="f.id"
              :item="f"
              kind="folder"
              :selected="selection.has(f.id)"
              @select="selection.handleClick(f.id, $event)"
              @open="openFolder(f.id)"
              @contextmenu="openContextMenu($event, f.id)"
              @dragstart="onDragStart($event, f.id)"
              @dragend="drag.end()"
              @drop="onDropInto($event, f.id)"
              @drop-files="onFilesDroppedInto($event, f.id)"
            />
            <BrowserPendingRow v-for="u in pendingUploads" :key="u.id" :item="u" />
            <BrowserItemRow
              v-for="f in sortedFiles"
              :key="f.id"
              :item="f"
              kind="file"
              :selected="selection.has(f.id)"
              @dragstart="onDragStart($event, f.id)"
              @dragend="drag.end()"
              @select="selection.handleClick(f.id, $event)"
              @open="openFile(f.id)"
              @contextmenu="openContextMenu($event, f.id)"
            />
          </div>
        </div>
      </template>
    </template>

    <div
      v-if="dragging"
      class="pointer-events-none absolute inset-0 z-400 grid place-items-center rounded-xl border-2 border-dashed border-brand bg-brand/8 text-[15px] font-medium select-none"
    >
      <span>Drop files or folders to upload</span>
    </div>

    <input ref="fileInput" type="file" multiple hidden @change="onPicked" />
    <!-- webkitdirectory is non-standard but universally supported, and the only
         way to let someone pick a directory rather than files. -->
    <input
      ref="folderInput"
      type="file"
      multiple
      webkitdirectory
      directory
      hidden
      @change="onFolderPicked"
    />

    <BrowserNewFolderModal
      v-if="data"
      v-model:show="showNewFolder"
      :parent-id="data.folder.id"
      @created="onFolderCreated"
    />

    <NModal
      :show="!!renaming"
      preset="dialog"
      title="Rename"
      positive-text="Save"
      negative-text="Cancel"
      @update:show="(v) => !v && (renaming = null)"
      @positive-click="commitRename"
    >
      <NInput
        v-if="renaming"
        v-model:value="renaming.name"
        autofocus
        @keydown.enter="commitRename"
      />
    </NModal>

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

    <BrowserDetailsModal v-model:show="showDetails" :target="detailsTarget" />

    <!-- Two dialogs, because a file share and a folder share have little in
         common beyond the word: no upload permission, no invitations. -->
    <ShareFileModal
      v-if="shareTarget?.kind === 'file'"
      v-model:show="showShare"
      :file-id="shareTarget.id"
      :file-name="shareTarget.name"
    />
    <ShareModal
      v-else-if="shareTarget"
      v-model:show="showShare"
      :folder-id="shareTarget.id"
      :folder-name="shareTarget.name"
    />

    <BrowserUploadQueue />

    <ViewerFileViewer
      v-model:index="viewerIndex"
      :files="viewableFiles as any[]"
      :src-for="fileSrc"
    />

    <MoveModal
      v-model:show="showMove"
      :folder-ids="moveSelection.folderIds"
      :file-ids="moveSelection.fileIds"
      :current-folder-id="data?.folder.id ?? null"
      @moved="onMoved"
    />

    <AccessLostModal :show="accessLost" />
  </div>
</template>

<style scoped>
/*
 * A breadcrumb under a drag it would accept.
 *
 * Plain CSS rather than a utility: the class lands on a naive-ui component root,
 * where an `@apply bg-*` would lose to its own unlayered rules (PLAN §8.4b).
 */
.is-crumb-target {
  background: rgb(59 130 246 / 18%);
  border-radius: 6px;
  outline: 2px solid var(--color-brand);
  outline-offset: 1px;
}
</style>
