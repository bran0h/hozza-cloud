<script setup lang="ts">
import { NAvatar, NModal, NSpin, NTag, NText } from 'naive-ui'
import { formatBytes, formatDateTime, formatDuration, formatFileType } from '~/utils/format'

const props = defineProps<{ target: { id: string; kind: 'folder' | 'file' } | null }>()
const show = defineModel<boolean>('show', { required: true })

const endpoint = computed(() => {
  if (!props.target) return null
  return props.target.kind === 'folder'
    ? `/api/folders/${props.target.id}/details`
    : `/api/files/${props.target.id}/details`
})

const details = ref<any>(null)
const pending = ref(false)
const failed = ref<string | null>(null)

async function load() {
  if (!endpoint.value) return
  pending.value = true
  failed.value = null
  details.value = null
  try {
    details.value = await $fetch<any>(endpoint.value)
  } catch (e: any) {
    failed.value = e?.data?.message ?? 'Could not load details'
  } finally {
    pending.value = false
  }
}

// Refetch on open rather than caching: sizes and share counts move, and a stale
// panel is worse than a brief spinner.
watch(show, (open) => open && load())
watch(endpoint, () => show.value && load())

const isFolder = computed(() => details.value?.kind === 'folder')

const who = computed(() => {
  const o = details.value?.owner
  if (!o) return 'Unknown'
  return o.full_name || o.email || 'Unknown'
})

const dimensions = computed(() => {
  const d = details.value
  return d?.width && d?.height ? `${d.width} × ${d.height}` : null
})

const PREVIEW_LABEL: Record<string, string> = {
  ready: 'Generated',
  pending: 'Not generated yet',
  unsupported: 'Not supported for this format',
  failed: 'Generation failed',
  none: 'Not applicable',
}

/** Only rows with a value are rendered — empty fields are noise. */
const rows = computed(() => {
  const d = details.value
  if (!d) return []

  const common = [
    ['Name', d.name],
    ['Location', d.path?.length ? d.path.join(' / ') : null],
    ['Owner', who.value],
    ['Created', formatDateTime(d.createdAt)],
    ['Modified', formatDateTime(d.updatedAt)],
  ]

  if (isFolder.value) {
    return [
      ...common,
      [
        'Contents',
        `${d.fileCount} file${d.fileCount === 1 ? '' : 's'}, ${d.subfolderCount} subfolder${d.subfolderCount === 1 ? '' : 's'}`,
      ],
      ['Total size', formatBytes(d.sizeBytes)],
      [
        'Shared with',
        d.shareCount === null
          ? null
          : d.shareCount === 0
            ? 'Nobody'
            : `${d.shareCount} link${d.shareCount === 1 ? '' : 's'} or person`,
      ],
      ['Your access', d.permission],
    ].filter(([, v]) => v != null && v !== '')
  }

  return [
    ...common,
    ['Type', formatFileType(d.mimeType, d.extension)],
    ['Content type', d.mimeType],
    ['Size', `${formatBytes(d.sizeBytes)} (${d.sizeBytes.toLocaleString()} bytes)`],
    ['Dimensions', dimensions.value],
    ['Duration', formatDuration(d.durationSeconds)],
    ['Preview', PREVIEW_LABEL[d.previewStatus] ?? d.previewStatus],
    ['Checksum', d.checksum],
    ['Your access', d.permission],
  ].filter(([, v]) => v != null && v !== '')
})
</script>

<template>
  <NModal
    v-model:show="show"
    preset="card"
    style="max-width: 520px"
    :title="isFolder ? 'Folder details' : 'File details'"
  >
    <NSpin :show="pending">
      <NText v-if="failed" type="error">
        {{ failed }}
      </NText>

      <div v-else-if="details" class="wrap">
        <div class="hero">
          <img
            v-if="!isFolder && details.previewStatus === 'ready'"
            :src="`/api/files/${details.id}/url?variant=thumb`"
            :alt="''"
            class="thumb"
          />
          <img
            v-else
            :src="isFolder ? '/icons/filetypes/folder.svg' : '/icons/filetypes/generic.svg'"
            :alt="''"
            class="icon"
            aria-hidden="true"
          />
          <div class="title">
            <NText strong>
              {{ details.name }}
            </NText>
            <NTag
              v-if="details.status && details.status !== 'ready'"
              size="small"
              :type="details.status === 'failed' ? 'error' : 'warning'"
            >
              {{ details.status }}
            </NTag>
          </div>
        </div>

        <dl class="rows">
          <template v-for="[label, value] in rows" :key="label">
            <dt>{{ label }}</dt>
            <dd>
              <NAvatar
                v-if="label === 'Owner' && details.owner?.avatar_url"
                :src="details.owner.avatar_url"
                :size="18"
                round
                class="av"
              />
              <span :class="{ mono: label === 'Checksum' }">{{ value }}</span>
              <NText
                v-if="label === 'Owner' && details.owner?.full_name && details.owner?.email"
                depth="3"
                class="sub"
              >
                {{ details.owner.email }}
              </NText>
            </dd>
          </template>
        </dl>
      </div>
    </NSpin>
  </NModal>
</template>

<style scoped>
.wrap {
  min-height: 120px;
}
.hero {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 18px;
}
.thumb {
  width: 56px;
  height: 56px;
  object-fit: cover;
  border-radius: 8px;
  flex: none;
}
.icon {
  width: 44px;
  height: 44px;
  flex: none;
  opacity: 0.85;
}
.title {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex-wrap: wrap;
}

.rows {
  display: grid;
  grid-template-columns: 116px minmax(0, 1fr);
  gap: 8px 16px;
  margin: 0;
  font-size: 13px;
}
dt {
  opacity: 0.6;
}
dd {
  margin: 0;
  min-width: 0;
  overflow-wrap: anywhere;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
}
.sub {
  font-size: 12px;
}
.av {
  flex: none;
}

@media (max-width: 480px) {
  .rows {
    grid-template-columns: 1fr;
    gap: 2px 0;
  }
  dt {
    margin-top: 8px;
  }
}
</style>
