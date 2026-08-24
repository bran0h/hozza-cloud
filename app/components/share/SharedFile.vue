<script setup lang="ts">
import { NButton, NText } from 'naive-ui'
import { viewerKindFor } from '~~/shared/constants'
import { formatBytes, formatDateTime, formatFileType } from '~/utils/format'

const props = defineProps<{
  token: string
  file: {
    id: string
    name: string
    extension: string | null
    mime_type: string
    size_bytes: string | number
    preview_status: string
    updated_at: string
  }
}>()

/*
 * One file, and nothing about where it came from.
 *
 * A file link deliberately carries no folder, no breadcrumb and no owner — that
 * is the whole difference between sharing a file and sharing its folder, and the
 * page should not imply otherwise.
 */
const src = computed(() => `/api/share/${props.token}/files/${props.file.id}/url`)
const kind = computed(() => viewerKindFor(props.file.mime_type, props.file.extension))
const viewerIndex = ref<number | null>(null)

function download() {
  window.location.href = `${src.value}?download=1`
}

function srcFor(_file: { id: string }, opts?: { download?: boolean }) {
  return `${src.value}${opts?.download ? '?download=1' : ''}`
}
</script>

<template>
  <div class="mx-auto max-w-[720px] pt-[6vh]">
    <div class="border-line rounded-xl border p-5">
      <!-- The preview is the point of opening a link, so it leads. -->
      <button
        v-if="kind !== 'none'"
        type="button"
        class="preview"
        :aria-label="`Open ${file.name}`"
        @click="viewerIndex = 0"
      >
        <img
          v-if="file.preview_status === 'ready'"
          :src="`${src}?variant=thumb`"
          alt=""
          aria-hidden="true"
          class="max-h-[42vh] max-w-full rounded-lg object-contain"
        />
        <BrowserFileTypeIcon v-else src="/icons/filetypes/generic.svg" class="size-20 opacity-70" />
        <span class="preview-hint">Click to open</span>
      </button>

      <div class="mt-4 flex flex-wrap items-end justify-between gap-4">
        <div class="min-w-0">
          <p class="m-0 truncate text-[15px] font-medium" :title="file.name">{{ file.name }}</p>
          <NText depth="3" class="text-xs">
            {{ formatFileType(file.mime_type, file.extension) }} ·
            {{ formatBytes(file.size_bytes) }} · {{ formatDateTime(file.updated_at) }}
          </NText>
        </div>

        <div class="flex flex-none items-center gap-2">
          <NButton v-if="kind !== 'none'" size="small" @click="viewerIndex = 0"> Open </NButton>
          <NButton size="small" type="primary" @click="download"> Download </NButton>
        </div>
      </div>
    </div>

    <ViewerFileViewer v-model:index="viewerIndex" :files="[file] as any[]" :src-for="srcFor" />
  </div>
</template>

<style scoped>
.preview {
  display: grid;
  place-items: center;
  gap: 10px;
  width: 100%;
  min-height: 180px;
  padding: 16px;
  font: inherit;
  color: inherit;
  background: rgb(128 128 128 / 8%);
  border: 0;
  border-radius: 10px;
  cursor: pointer;
}
.preview:hover {
  background: rgb(128 128 128 / 14%);
}
.preview:focus-visible {
  outline: 2px solid var(--color-brand);
  outline-offset: 2px;
}
.preview-hint {
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  opacity: 0.5;
}
</style>
