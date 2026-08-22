<script setup lang="ts">
import type { DropdownOption } from 'naive-ui'
import {
  NBreadcrumb, NBreadcrumbItem, NButton, NButtonGroup, NDropdown, NEmpty,
  NInput, NModal, NSpace, NSpin, NText, NTooltip, useDialog, useMessage,
} from 'naive-ui'
import { SORT_LABELS, sortItems } from '~/composables/useDrivePrefs'
import type { FileRow, FolderRow } from '~~/shared/types'

const route = useRoute()
const user = useSupabaseUser()
const message = useMessage()
const dialog = useDialog()
const { load: loadIcons } = useIcons()
const { sortKey, sortDir, view, toggleDir } = useDrivePrefs()
const { enqueue, items: uploads } = useUploader()

// No id in the URL means the caller's own root; the server resolves it so the
// client never has to know the root's id up front.
const folderKey = computed(() => (route.params.id as string) || 'root')

const { data, pending, error, refresh } = await useFetch(
  () => `/api/folders/${folderKey.value}`,
  { key: () => `folder-${folderKey.value}`, watch: [folderKey] },
)

await loadIcons()
useHead({ title: () => data.value?.folder.name ?? 'Drive' })

const canWrite = computed(() => data.value?.permission === 'owner' || data.value?.permission === 'upload')
const isOwner = computed(() => data.value?.permission === 'owner')

/**
 * A read-only share member can select an item but must not be offered rename or
 * delete. The API refuses them either way; showing the buttons just invites a
 * pointless error. Owners may act on anything here, upload members only on what
 * they uploaded themselves.
 */
const selectedIsMine = computed(() => {
  if (!selected.value || !data.value) return false
  if (isOwner.value) return true
  const file = data.value.files.find((f: any) => f.id === selected.value)
  return file ? file.owner_id === user.value?.id : false
})
const canModifySelection = computed(() => canWrite.value && selectedIsMine.value)
const isEmpty = computed(() => !data.value?.folders.length && !data.value?.files.length)

// Folders always precede files, and each group is sorted independently — the
// alternative (one mixed list) makes a folder impossible to find once a
// directory has more than a screenful of files in it.
const sortedFolders = computed(() =>
  sortItems<FolderRow>((data.value?.folders ?? []) as FolderRow[], sortKey.value, sortDir.value))
const sortedFiles = computed(() =>
  sortItems<FileRow>((data.value?.files ?? []) as FileRow[], sortKey.value, sortDir.value))

const sortOptions = computed<DropdownOption[]>(() =>
  (Object.keys(SORT_LABELS) as Array<keyof typeof SORT_LABELS>).map(key => ({
    label: SORT_LABELS[key],
    key,
    icon: key === sortKey.value ? () => h('span', { style: 'font-size:12px' }, '✓') : undefined,
  })),
)

// ── selection ───────────────────────────────────────────────────────────────
const selected = ref<string | null>(null)
function select(id: string) {
  selected.value = selected.value === id ? null : id
}

// ── navigation ──────────────────────────────────────────────────────────────
function openFolder(id: string) {
  navigateTo(`/drive/${id}`)
}

function openFile(id: string) {
  window.open(`/api/files/${id}/url`, '_blank', 'noopener')
}

// ── upload ──────────────────────────────────────────────────────────────────
const fileInput = ref<HTMLInputElement>()
const dragging = ref(false)
let dragDepth = 0

function pickFiles() {
  fileInput.value?.click()
}

function onPicked(e: Event) {
  const input = e.target as HTMLInputElement
  if (input.files?.length && data.value) enqueue(input.files, data.value.folder.id)
  input.value = ''
}

function onDrop(e: DragEvent) {
  dragDepth = 0
  dragging.value = false
  if (!canWrite.value || !data.value) return
  const files = e.dataTransfer?.files
  if (files?.length) enqueue(files, data.value.folder.id)
}

// dragenter/dragleave fire for every child element, so count depth rather than
// toggling on each event — otherwise the overlay flickers as the cursor moves.
function onDragEnter() {
  if (!canWrite.value) return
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

// refresh the listing once the queue drains
watch(() => uploads.value.filter(u => u.state === 'done').length, (now, before) => {
  if (now > before) refresh()
})

// ── new folder ──────────────────────────────────────────────────────────────
const showNewFolder = ref(false)
const newFolderName = ref('')
const creating = ref(false)

async function createFolder() {
  if (!newFolderName.value.trim() || !data.value) return
  creating.value = true
  try {
    await $fetch('/api/folders', {
      method: 'POST',
      body: { parentId: data.value.folder.id, name: newFolderName.value.trim() },
    })
    showNewFolder.value = false
    newFolderName.value = ''
    await refresh()
  }
  catch (e: any) {
    message.error(e?.data?.message ?? 'Could not create the folder')
  }
  finally {
    creating.value = false
  }
}

// ── context menu ────────────────────────────────────────────────────────────
const menu = reactive({ show: false, x: 0, y: 0 })

function openContextMenu(e: MouseEvent, id?: string) {
  // Right-clicking an item also selects it, so the menu and the toolbar always
  // agree about what is being acted on.
  if (id) selected.value = id
  else selected.value = null

  menu.show = false
  menu.x = e.clientX
  menu.y = e.clientY
  // Re-show on the next tick, otherwise naive-ui keeps the previous position
  // when the menu is already open and you right-click something else.
  nextTick(() => {
    menu.show = true
  })
}

const menuOptions = computed<DropdownOption[]>(() => {
  const folder = data.value?.folders.find((f: any) => f.id === selected.value)
  const file = data.value?.files.find((f: any) => f.id === selected.value)

  if (!folder && !file) {
    // Background click: offer the things that act on this folder.
    return canWrite.value
      ? [
          { label: 'Upload files', key: 'upload' },
          { label: 'New folder', key: 'new-folder' },
        ]
      : [{ label: 'Nothing to do here', key: 'noop', disabled: true }]
  }

  const options: DropdownOption[] = [{ label: 'Open', key: 'open' }]
  if (file) {
    options.push({ label: 'Download', key: 'download' })
  }
  if (canModifySelection.value) {
    options.push(
      { type: 'divider', key: 'd1' },
      { label: 'Rename', key: 'rename' },
      { label: 'Move to trash', key: 'delete' },
    )
  }
  return options
})

function onMenuSelect(key: string) {
  menu.show = false
  switch (key) {
    case 'open': {
      const folder = data.value?.folders.find((f: any) => f.id === selected.value)
      if (folder) openFolder(folder.id)
      else if (selected.value) openFile(selected.value)
      break
    }
    case 'download':
      if (selected.value) window.open(`/api/files/${selected.value}/url?download=1`, '_blank', 'noopener')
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
    case 'new-folder':
      showNewFolder.value = true
      break
  }
}

// ── rename / delete ─────────────────────────────────────────────────────────
const renaming = ref<{ kind: 'file' | 'folder', id: string, name: string } | null>(null)

function startRename() {
  if (!selected.value || !data.value) return
  const folder = data.value.folders.find((f: any) => f.id === selected.value)
  if (folder) return void (renaming.value = { kind: 'folder', id: folder.id, name: folder.name })
  const file = data.value.files.find((f: any) => f.id === selected.value)
  if (file) renaming.value = { kind: 'file', id: file.id, name: file.name }
}

async function commitRename() {
  if (!renaming.value?.name.trim()) return
  const { kind, id, name } = renaming.value
  try {
    await $fetch(`/api/${kind === 'file' ? 'files' : 'folders'}/${id}`, {
      method: 'PATCH', body: { name: name.trim() },
    })
    renaming.value = null
    await refresh()
  }
  catch (e: any) {
    message.error(e?.data?.message ?? 'Rename failed')
  }
}

function confirmDelete() {
  if (!selected.value || !data.value) return
  const folder = data.value.folders.find((f: any) => f.id === selected.value)
  const file = data.value.files.find((f: any) => f.id === selected.value)
  const target = folder ?? file
  if (!target) return

  dialog.warning({
    title: `Move to trash?`,
    content: folder
      ? `"${target.name}" and everything inside it will be moved to the trash.`
      : `"${target.name}" will be moved to the trash.`,
    positiveText: 'Move to trash',
    negativeText: 'Cancel',
    onPositiveClick: async () => {
      try {
        await $fetch(`/api/${folder ? 'folders' : 'files'}/${target.id}`, { method: 'DELETE' })
        selected.value = null
        await refresh()
      }
      catch (e: any) {
        message.error(e?.data?.message ?? 'Delete failed')
      }
    },
  })
}
</script>

<template>
  <div
    class="browser"
    @dragenter.prevent="onDragEnter"
    @dragleave.prevent="onDragLeave"
    @dragover.prevent
    @drop.prevent="onDrop"
    @contextmenu.prevent="openContextMenu($event)"
  >
    <div
      v-if="error"
      class="center"
    >
      <NEmpty :description="(error as any)?.data?.message ?? 'Could not open this folder'" />
    </div>

    <template v-else>
      <div class="toolbar">
        <NBreadcrumb>
          <NBreadcrumbItem @click="navigateTo('/drive')">
            My Drive
          </NBreadcrumbItem>
          <NBreadcrumbItem
            v-for="crumb in (data?.breadcrumbs ?? []).slice(1)"
            :key="crumb.id"
            @click="openFolder(crumb.id)"
          >
            {{ crumb.name }}
          </NBreadcrumbItem>
          <NBreadcrumbItem v-if="!data?.isRoot">
            {{ data?.folder.name }}
          </NBreadcrumbItem>
        </NBreadcrumb>

        <NSpace
          :wrap="false"
          size="small"
        >
          <NDropdown
            trigger="click"
            :options="sortOptions"
            @select="(k: any) => (sortKey = k)"
          >
            <NButton
              size="small"
              quaternary
            >
              Sort: {{ SORT_LABELS[sortKey] }}
            </NButton>
          </NDropdown>

          <NTooltip :delay="400">
            <template #trigger>
              <NButton
                size="small"
                quaternary
                :aria-label="sortDir === 'asc' ? 'Sort descending' : 'Sort ascending'"
                @click="toggleDir"
              >
                <span
                  class="dir"
                  :class="{ desc: sortDir === 'desc' }"
                  aria-hidden="true"
                >↑</span>
              </NButton>
            </template>
            {{ sortDir === 'asc' ? 'Ascending' : 'Descending' }}
          </NTooltip>

          <NButtonGroup size="small">
            <NButton
              :type="view === 'grid' ? 'primary' : 'default'"
              :ghost="view === 'grid'"
              aria-label="Grid view"
              @click="view = 'grid'"
            >
              <svg
                viewBox="0 0 16 16"
                width="14"
                height="14"
                fill="currentColor"
                aria-hidden="true"
              >
                <rect
                  x="1"
                  y="1"
                  width="6"
                  height="6"
                  rx="1.4"
                />
                <rect
                  x="9"
                  y="1"
                  width="6"
                  height="6"
                  rx="1.4"
                />
                <rect
                  x="1"
                  y="9"
                  width="6"
                  height="6"
                  rx="1.4"
                />
                <rect
                  x="9"
                  y="9"
                  width="6"
                  height="6"
                  rx="1.4"
                />
              </svg>
            </NButton>
            <NButton
              :type="view === 'list' ? 'primary' : 'default'"
              :ghost="view === 'list'"
              aria-label="List view"
              @click="view = 'list'"
            >
              <svg
                viewBox="0 0 16 16"
                width="14"
                height="14"
                fill="currentColor"
                aria-hidden="true"
              >
                <rect
                  x="1"
                  y="2"
                  width="14"
                  height="2"
                  rx="1"
                />
                <rect
                  x="1"
                  y="7"
                  width="14"
                  height="2"
                  rx="1"
                />
                <rect
                  x="1"
                  y="12"
                  width="14"
                  height="2"
                  rx="1"
                />
              </svg>
            </NButton>
          </NButtonGroup>

          <template v-if="selected && canModifySelection">
            <NButton
              size="small"
              @click="startRename"
            >
              Rename
            </NButton>
            <NButton
              size="small"
              type="error"
              ghost
              @click="confirmDelete"
            >
              Delete
            </NButton>
          </template>
          <NButton
            v-if="canWrite"
            size="small"
            @click="showNewFolder = true"
          >
            New folder
          </NButton>
          <NButton
            v-if="canWrite"
            size="small"
            type="primary"
            @click="pickFiles"
          >
            Upload
          </NButton>
        </NSpace>
      </div>

      <div
        v-if="pending"
        class="center"
      >
        <NSpin />
      </div>

      <div
        v-else-if="isEmpty"
        class="center"
      >
        <NEmpty :description="canWrite ? 'Drop files here to upload' : 'This folder is empty'">
          <template
            v-if="canWrite"
            #extra
          >
            <NButton
              size="small"
              @click="pickFiles"
            >
              Choose files
            </NButton>
          </template>
        </NEmpty>
      </div>

      <template v-else>
        <!-- Grid -->
        <template v-if="view === 'grid'">
          <section
            v-if="sortedFolders.length"
            class="section"
          >
            <NText
              depth="3"
              class="label"
            >
              Folders
            </NText>
            <div class="grid">
              <BrowserFolderCard
                v-for="f in sortedFolders"
                :key="f.id"
                :folder="f"
                :selected="selected === f.id"
                @select="select(f.id)"
                @open="openFolder(f.id)"
                @contextmenu="openContextMenu($event, f.id)"
              />
            </div>
          </section>

          <section
            v-if="sortedFiles.length"
            class="section"
          >
            <NText
              depth="3"
              class="label"
            >
              Files
            </NText>
            <div class="grid">
              <BrowserFileCard
                v-for="f in sortedFiles"
                :key="f.id"
                :file="f"
                :selected="selected === f.id"
                @select="select(f.id)"
                @open="openFile(f.id)"
                @contextmenu="openContextMenu($event, f.id)"
              />
            </div>
          </section>
        </template>

        <!-- List -->
        <div
          v-else
          class="list"
        >
          <div class="list-head">
            <span>Name</span>
            <span class="col-type">Type</span>
            <span class="col-size">Size</span>
            <span class="col-date">Created</span>
            <span class="col-date last">Modified</span>
          </div>

          <BrowserItemRow
            v-for="f in sortedFolders"
            :key="f.id"
            :item="f"
            kind="folder"
            :selected="selected === f.id"
            @select="select(f.id)"
            @open="openFolder(f.id)"
            @contextmenu="openContextMenu($event, f.id)"
          />
          <BrowserItemRow
            v-for="f in sortedFiles"
            :key="f.id"
            :item="f"
            kind="file"
            :selected="selected === f.id"
            @select="select(f.id)"
            @open="openFile(f.id)"
            @contextmenu="openContextMenu($event, f.id)"
          />
        </div>
      </template>
    </template>

    <div
      v-if="dragging"
      class="dropzone"
    >
      <span>Drop to upload</span>
    </div>

    <input
      ref="fileInput"
      type="file"
      multiple
      hidden
      @change="onPicked"
    >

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

    <NModal
      :show="!!renaming"
      preset="dialog"
      title="Rename"
      positive-text="Save"
      negative-text="Cancel"
      @update:show="v => !v && (renaming = null)"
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

    <BrowserUploadQueue />
  </div>
</template>

<style scoped>
.browser { position: relative; min-height: calc(100vh - 104px); }
/* Chrome is for clicking, not reading — but leave form fields selectable. */
.toolbar, .label, .dropzone { user-select: none; -webkit-user-select: none; }
.toolbar :where(input, textarea) { user-select: text; -webkit-user-select: text; }
.toolbar {
  display: flex; align-items: center; justify-content: space-between;
  gap: 16px; flex-wrap: wrap; margin-bottom: 20px;
}
.section { margin-bottom: 28px; }
.label { display: block; font-size: 12px; text-transform: uppercase; letter-spacing: .04em; margin-bottom: 10px; }
/*
 * auto-fill + minmax rather than fixed breakpoints: the column count then
 * follows the actual available width continuously, so it stays right at any
 * viewport and inside a narrowed window, not just at the sizes we guessed.
 */
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(var(--card-min, 168px), 1fr));
  gap: 14px;
}
@media (max-width: 700px) { .grid { --card-min: 132px; gap: 10px; } }
@media (min-width: 1800px) { .grid { --card-min: 190px; } }

/* Column widths mirror ItemRow.vue — they must stay in step or the header
   drifts out of alignment with the rows beneath it. */
.list { display: flex; flex-direction: column; gap: 2px; }
.list-head {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 130px 90px 160px 160px;
  gap: 12px;
  padding: 0 12px 8px;
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: .04em;
  opacity: .55;
  user-select: none;
  -webkit-user-select: none;
  border-bottom: 1px solid var(--n-border-color, rgba(128, 128, 128, .18));
  margin-bottom: 6px;
}
.col-size { text-align: right; }
@media (max-width: 1100px) {
  .list-head { grid-template-columns: minmax(0, 1fr) 130px 90px 160px; }
  .col-date.last { display: none; }
}
@media (max-width: 860px) {
  .list-head { grid-template-columns: minmax(0, 1fr) 130px 90px; }
  .col-date { display: none; }
}
@media (max-width: 620px) {
  .list-head { grid-template-columns: minmax(0, 1fr) 90px; }
  .col-type { display: none; }
}

.dir { display: inline-block; transition: transform .18s ease; font-size: 13px; line-height: 1; }
.dir.desc { transform: rotate(180deg); }
.center { display: grid; place-items: center; padding: 64px 0; }
.dropzone {
  position: absolute; inset: 0; z-index: 400;
  display: grid; place-items: center;
  border: 2px dashed #3b82f6; border-radius: 12px;
  background: rgba(59, 130, 246, .08);
  font-size: 15px; font-weight: 500; pointer-events: none;
}
</style>
