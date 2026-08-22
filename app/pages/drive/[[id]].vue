<script setup lang="ts">
import {
  NBreadcrumb, NBreadcrumbItem, NButton, NEmpty, NGrid, NGridItem, NInput,
  NModal, NSpace, NSpin, NText, useDialog, useMessage,
} from 'naive-ui'

const route = useRoute()
const message = useMessage()
const dialog = useDialog()
const { load: loadIcons } = useIcons()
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
const isEmpty = computed(() => !data.value?.folders.length && !data.value?.files.length)

// ── selection ───────────────────────────────────────────────────────────────
const selected = ref<string | null>(null)
function select(id: string) { selected.value = selected.value === id ? null : id }

// ── navigation ──────────────────────────────────────────────────────────────
function openFolder(id: string) { navigateTo(`/drive/${id}`) }
function openFile(id: string) { window.open(`/api/files/${id}/url`, '_blank', 'noopener') }

// ── upload ──────────────────────────────────────────────────────────────────
const fileInput = ref<HTMLInputElement>()
const dragging = ref(false)
let dragDepth = 0

function pickFiles() { fileInput.value?.click() }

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
function onDragEnter() { if (canWrite.value) { dragDepth++; dragging.value = true } }
function onDragLeave() { if (--dragDepth <= 0) { dragDepth = 0; dragging.value = false } }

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
  } catch (e: any) {
    message.error(e?.data?.message ?? 'Could not create the folder')
  } finally {
    creating.value = false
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
  } catch (e: any) {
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
      } catch (e: any) {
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
  >
    <div v-if="error" class="center">
      <NEmpty :description="(error as any)?.data?.message ?? 'Could not open this folder'" />
    </div>

    <template v-else>
      <div class="toolbar">
        <NBreadcrumb>
          <NBreadcrumbItem @click="navigateTo('/drive')">My Drive</NBreadcrumbItem>
          <NBreadcrumbItem
            v-for="crumb in (data?.breadcrumbs ?? []).slice(1)" :key="crumb.id"
            @click="openFolder(crumb.id)"
          >
            {{ crumb.name }}
          </NBreadcrumbItem>
          <NBreadcrumbItem v-if="!data?.isRoot">{{ data?.folder.name }}</NBreadcrumbItem>
        </NBreadcrumb>

        <NSpace :wrap="false" size="small">
          <template v-if="selected">
            <NButton size="small" @click="startRename">Rename</NButton>
            <NButton size="small" type="error" ghost @click="confirmDelete">Delete</NButton>
          </template>
          <NButton v-if="canWrite" size="small" @click="showNewFolder = true">New folder</NButton>
          <NButton v-if="canWrite" size="small" type="primary" @click="pickFiles">Upload</NButton>
        </NSpace>
      </div>

      <div v-if="pending" class="center"><NSpin /></div>

      <div v-else-if="isEmpty" class="center">
        <NEmpty :description="canWrite ? 'Drop files here to upload' : 'This folder is empty'">
          <template v-if="canWrite" #extra>
            <NButton size="small" @click="pickFiles">Choose files</NButton>
          </template>
        </NEmpty>
      </div>

      <template v-else>
        <section v-if="data?.folders.length" class="section">
          <NText depth="3" class="label">Folders</NText>
          <NGrid cols="2 s:3 m:4 l:5 xl:6" :x-gap="12" :y-gap="12" responsive="screen">
            <NGridItem v-for="f in data.folders" :key="f.id">
              <BrowserFolderCard
                :folder="f" :selected="selected === f.id"
                @select="select(f.id)" @open="openFolder(f.id)"
              />
            </NGridItem>
          </NGrid>
        </section>

        <section v-if="data?.files.length" class="section">
          <NText depth="3" class="label">Files</NText>
          <NGrid cols="2 s:3 m:4 l:5 xl:6" :x-gap="12" :y-gap="12" responsive="screen">
            <NGridItem v-for="f in data.files" :key="f.id">
              <BrowserFileCard
                :file="f" :selected="selected === f.id"
                @select="select(f.id)" @open="openFile(f.id)"
              />
            </NGridItem>
          </NGrid>
        </section>
      </template>
    </template>

    <div v-if="dragging" class="dropzone"><span>Drop to upload</span></div>

    <input ref="fileInput" type="file" multiple hidden @change="onPicked">

    <NModal
      v-model:show="showNewFolder" preset="dialog" title="New folder"
      positive-text="Create" negative-text="Cancel"
      :loading="creating" @positive-click="createFolder"
    >
      <NInput
        v-model:value="newFolderName" placeholder="Folder name" autofocus
        @keydown.enter="createFolder"
      />
    </NModal>

    <NModal
      :show="!!renaming" preset="dialog" title="Rename"
      positive-text="Save" negative-text="Cancel"
      @update:show="v => !v && (renaming = null)" @positive-click="commitRename"
    >
      <NInput
        v-if="renaming" v-model:value="renaming.name" autofocus
        @keydown.enter="commitRename"
      />
    </NModal>

    <BrowserUploadQueue />
  </div>
</template>

<style scoped>
.browser { position: relative; min-height: calc(100vh - 104px); }
.toolbar {
  display: flex; align-items: center; justify-content: space-between;
  gap: 16px; flex-wrap: wrap; margin-bottom: 20px;
}
.section { margin-bottom: 28px; }
.label { display: block; font-size: 12px; text-transform: uppercase; letter-spacing: .04em; margin-bottom: 10px; }
.center { display: grid; place-items: center; padding: 64px 0; }
.dropzone {
  position: absolute; inset: 0; z-index: 400;
  display: grid; place-items: center;
  border: 2px dashed #3b82f6; border-radius: 12px;
  background: rgba(59, 130, 246, .08);
  font-size: 15px; font-weight: 500; pointer-events: none;
}
</style>
