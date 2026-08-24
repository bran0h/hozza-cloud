<script setup lang="ts">
import { NProgress, NText } from 'naive-ui'
import type { UploadItem } from '~/composables/useUploader'

defineProps<{ item: UploadItem }>()

const LABEL: Record<string, string> = {
  queued: 'Waiting',
  thumbnailing: 'Preparing',
  uploading: 'Uploading',
  finalising: 'Finishing',
  error: 'Failed',
}
</script>

<template>
  <!-- Same grid tracks as a real row, so the columns stay in line while a file
       is on its way in. -->
  <div class="browser-row is-pending" aria-busy="true">
    <div class="cell flex min-w-0 items-center gap-2.5 text-[13px]">
      <BrowserFileTypeIcon src="/icons/filetypes/generic.svg" class="size-6 flex-none opacity-60" />
      <span class="truncate">{{ item.file.name }}</span>
    </div>
    <div class="cell min-w-0 text-[13px]">
      <NText :type="item.state === 'error' ? 'error' : 'default'" depth="3">
        {{ item.error || LABEL[item.state] }}
      </NText>
    </div>
    <div class="cell col-span-4 min-w-0">
      <NProgress
        :percentage="item.progress"
        :status="item.state === 'error' ? 'error' : 'default'"
        :height="3"
        :show-indicator="false"
      />
    </div>
  </div>
</template>

<style scoped>
.is-pending {
  cursor: default;
  opacity: 0.65;
}
.cell {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
</style>
