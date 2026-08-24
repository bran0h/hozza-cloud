<script setup lang="ts">
import { NProgress, NText } from 'naive-ui'
import type { UploadItem } from '~/composables/useUploader'
import { formatBytes } from '~/utils/format'

const props = defineProps<{ item: UploadItem }>()

/*
 * A local preview, so the card shows the actual picture rather than a grey box.
 * Revoked on unmount: an object URL holds the whole file in memory until it is,
 * and a folder upload can be hundreds of files.
 */
const preview = ref<string | null>(null)

onMounted(() => {
  if (!props.item.file.type.startsWith('image/')) return
  try {
    preview.value = URL.createObjectURL(props.item.file)
  } catch {
    // Some environments refuse a File here. The icon is a fine stand-in — a
    // missing thumbnail must not take out the card that reports the upload.
  }
})

onBeforeUnmount(() => {
  if (preview.value) URL.revokeObjectURL(preview.value)
})

const LABEL: Record<string, string> = {
  queued: 'Waiting',
  thumbnailing: 'Preparing',
  uploading: 'Uploading',
  finalising: 'Finishing',
  error: 'Failed',
}
</script>

<template>
  <div class="browser-card is-pending" aria-busy="true">
    <div class="browser-thumb">
      <img v-if="preview" :src="preview" alt="" aria-hidden="true" class="size-full object-cover" />
      <BrowserFileTypeIcon
        v-else
        src="/icons/filetypes/generic.svg"
        class="w-[44%] max-w-[68px] opacity-60"
      />
    </div>

    <div class="flex min-w-0 flex-col gap-1 px-2.5 pt-2 pb-2.5">
      <span class="truncate text-[13px]" :title="item.file.name">{{ item.file.name }}</span>
      <NProgress
        :percentage="item.progress"
        :status="item.state === 'error' ? 'error' : 'default'"
        :height="3"
        :show-indicator="false"
      />
      <NText :type="item.state === 'error' ? 'error' : 'default'" depth="3" class="text-[11px]">
        {{ item.error || LABEL[item.state] || formatBytes(item.file.size) }}
      </NText>
    </div>
  </div>
</template>

<style scoped>
/* Dimmed and inert: there is nothing to open, select or rename yet. */
.is-pending {
  cursor: default;
  opacity: 0.65;
}
</style>
