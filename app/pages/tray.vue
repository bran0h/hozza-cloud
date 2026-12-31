<script setup lang="ts">
import { NButton, NSpin, NText } from 'naive-ui'
import { batchProgress } from '~/utils/batchProgress'
import { type Collected, entriesFromDrop, entriesFromInput } from '~/utils/directoryUpload'

/**
 * The window behind the desktop app's menu bar icon: drop something, and it
 * goes to your drive. Files land in the root, with no destination to pick.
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
 * The window is hidden rather than closed, so it can sit here for days. Asking
 * again when it comes back notices a sign-out, or another account, in the main one.
 */
function recheck() {
  if (progress.value === null) void refresh()
}
onMounted(() => window.addEventListener('focus', recheck))
onBeforeUnmount(() => window.removeEventListener('focus', recheck))

async function upload({ entries, skipped }: Collected) {
  reportSkipped(skipped)
  // Something dropped before the first answer waits for it instead of being lost.
  if (!rootId.value) await refresh()
  if (entries.length && rootId.value) await uploadEntries(entries, rootId.value)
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
    class="flex h-screen flex-col p-3 select-none"
    @dragenter.prevent="onDragEnter"
    @dragleave.prevent="onDragLeave"
    @dragover.prevent
    @drop.prevent="onDrop"
  >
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
        <NText depth="3" class="text-xs">They go straight to My Drive</NText>
        <NButton size="small" @click="fileInput?.click()">Choose files</NButton>
      </template>

      <input ref="fileInput" type="file" multiple class="hidden" @change="onPicked" />
    </section>

    <BrowserUploadQueue />
  </main>
</template>
