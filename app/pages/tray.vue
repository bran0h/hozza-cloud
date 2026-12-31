<script setup lang="ts">
import { NButton, NModal, NSpin, NText, useMessage } from 'naive-ui'
import FolderBrowser from '~/components/move/FolderBrowser.vue'
import type { PickedFolder } from '~/components/move/FolderBrowser.vue'
import { batchProgress } from '~/utils/batchProgress'
import { framelessWindow, windowCommand } from '~/utils/desktop'
import { type Collected, entriesFromDrop, entriesFromInput } from '~/utils/directoryUpload'

/**
 * The window behind the desktop app's menu bar icon: drop something, and it
 * goes to your drive, into the folder chosen here or the root of the drive.
 */
definePageMeta({ layout: false })

const { items, problems, reportSkipped } = useUploader()
const { preparing, uploadEntries } = useEntryUpload()

/*
 * The desktop app reads the percentage out of the title and shows it next to
 * the menu bar icon. That way the page needs no access to native APIs.
 */
const progress = computed(() => batchProgress(items.value))
useHead({ title: () => (progress.value === null ? 'Uploader' : `↑ ${progress.value}%`) })

const { data, error, status, refresh } = useFetch('/api/drive-root', { lazy: true, server: false })
const rootId = computed(() => data.value?.id ?? null)

watch(error, (e) => {
  if (e?.statusCode === 401) void navigateTo('/login?next=/tray', { replace: true })
  else if (e?.statusCode === 403) void navigateTo('/no-access', { replace: true })
})

/*
 * The chosen folder, remembered for next time. Null is the root of the drive.
 * Stored along with whose drive it is in, so signing in as somebody else does
 * not aim their files at it.
 */
const STORE = 'tray-folder'
const message = useMessage()
const folder = ref<PickedFolder | null>(null)

watch(rootId, restoreFolder, { immediate: true })
function restoreFolder(root: string | null) {
  folder.value = null
  if (!root) return
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null')
    if (saved?.root === root) folder.value = { id: saved.id, name: saved.name }
  } catch {
    // An unreadable preference is no preference.
  }
}

function setFolder(next: PickedFolder | null) {
  folder.value = next && next.id !== rootId.value ? next : null
  try {
    if (folder.value)
      localStorage.setItem(STORE, JSON.stringify({ ...folder.value, root: rootId.value }))
    else localStorage.removeItem(STORE)
  } catch {
    // Storage can be off; the choice then lasts until the window reloads.
  }
}

const choosing = ref(false)
const candidate = ref<PickedFolder | null>(null)
function choose() {
  setFolder(candidate.value)
  choosing.value = false
}

/**
 * Where to upload, or null when the chosen folder has been deleted meanwhile.
 * Then nothing goes up: files turning up somewhere else would be worse.
 */
async function destination(): Promise<string | null> {
  const chosen = folder.value
  if (!chosen) return rootId.value
  const { ok } = await $fetch<{ ok: boolean }>(`/api/folders/${chosen.id}/access`).catch(() => ({
    // Unreachable is not the same as gone. The upload itself reports that.
    ok: true,
  }))
  if (ok) return chosen.id
  setFolder(null)
  message.error(`“${chosen.name}” no longer exists. Nothing was uploaded.`, { duration: 8000 })
  return null
}

/*
 * The window is hidden rather than closed, so it can sit here for days. Asking
 * again when it comes back notices a sign-out, or another account, in the main one.
 */
function recheck() {
  if (progress.value === null) void refresh()
}
function closeWindow() {
  // The window only hides, and a button left focused would greet the next opening.
  ;(document.activeElement as HTMLElement | null)?.blur()
  if (framelessWindow() === 'tray') void windowCommand('close')
}

// There is no close button. An open dialog takes Escape for itself.
function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && !choosing.value) closeWindow()
}
onMounted(() => {
  window.addEventListener('focus', recheck)
  window.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => {
  window.removeEventListener('focus', recheck)
  window.removeEventListener('keydown', onKeydown)
})

async function upload({ entries, skipped }: Collected) {
  reportSkipped(skipped)
  // Something dropped before the first answer waits for it instead of being lost.
  if (!rootId.value) await refresh()
  if (!entries.length) return
  const target = await destination()
  if (target) await uploadEntries(entries, target)
}

// dragenter/dragleave fire for every child element, so count depth.
let depth = 0
const dragging = ref(false)
function onDragEnter() {
  depth++
  dragging.value = true
}
function onDragLeave() {
  depth = Math.max(0, depth - 1)
  dragging.value = depth > 0
}

async function onDrop(e: DragEvent) {
  depth = 0
  dragging.value = false
  // The DataTransfer is neutered once the handler yields, so read it first.
  if (e.dataTransfer) await upload(await entriesFromDrop(e.dataTransfer))
}

const fileInput = ref<HTMLInputElement>()
function onPicked(e: Event) {
  const input = e.target as HTMLInputElement
  // Read before clearing the input, which empties its live FileList.
  const collected = input.files?.length ? entriesFromInput(input.files) : null
  input.value = ''
  if (collected) void upload(collected)
}
</script>

<template>
  <main
    class="flex h-screen flex-col bg-black px-3 pt-[calc(var(--notch,0px)+12px)] pb-3 select-none"
    @dragenter.prevent="onDragEnter"
    @dragleave.prevent="onDragLeave"
    @dragover.prevent
    @drop.prevent="onDrop"
  >
    <!-- The desktop app sets `--notch`: how much of the top the notch hides. -->
    <section
      class="flex flex-1 flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed p-4 text-center transition-colors"
      :class="[
        dragging ? 'border-brand bg-brand/10' : 'border-line',
        (items.length || problems.length) && 'mb-[44vh]',
      ]"
    >
      <template v-if="status === 'success' && !rootId">
        <NText>This account has no drive of its own.</NText>
        <NText depth="3" class="text-xs">Open Hozzacloud to upload into a shared folder.</NText>
      </template>

      <template v-else-if="error && error.statusCode !== 401 && error.statusCode !== 403">
        <NText>Could not reach Hozzacloud.</NText>
        <NButton size="small" @click="refresh()">Try again</NButton>
      </template>

      <template v-else>
        <NSpin v-if="preparing" size="small" />
        <NText class="text-[15px] font-medium">
          {{ dragging ? 'Drop to upload' : 'Drop files or folders here' }}
        </NText>
        <div class="flex gap-2">
          <NButton size="small" @click="fileInput?.click()">Choose files</NButton>
          <!-- The desktop app opens this link in its main window. -->
          <NButton
            size="small"
            tag="a"
            :href="folder ? `/drive/${folder.id}` : '/drive'"
            target="_blank"
            @click="closeWindow"
          >
            Open explorer
          </NButton>
        </div>
        <button
          type="button"
          class="flex max-w-full cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-xs hover:bg-[rgb(128_128_128/12%)]"
          title="Choose where uploads go"
          @click="choosing = true"
        >
          <NText depth="3">Upload to</NText>
          <BrowserFileTypeIcon src="/icons/filetypes/folder.svg" class="size-4 flex-none" />
          <span class="truncate font-medium">{{ folder?.name ?? 'My Drive' }}</span>
          <span class="opacity-40">›</span>
        </button>
      </template>

      <input ref="fileInput" type="file" multiple class="hidden" @change="onPicked" />
    </section>

    <BrowserUploadQueue />

    <!-- Sized by style and spaced by wrappers: naive-ui's own CSS outranks utilities. -->
    <NModal
      v-model:show="choosing"
      preset="card"
      size="small"
      style="width: calc(100vw - 24px)"
      title="Upload to"
    >
      <FolderBrowser v-model="candidate" :start="folder?.id" />
      <div class="mt-3">
        <NButton type="primary" size="small" block :disabled="!candidate" @click="choose">
          <span class="truncate leading-normal">Upload to “{{ candidate?.name ?? '…' }}”</span>
        </NButton>
      </div>
    </NModal>
  </main>
</template>
