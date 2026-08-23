<script setup lang="ts">
import {
  NBreadcrumb,
  NBreadcrumbItem,
  NButton,
  NCard,
  NEmpty,
  NInput,
  NResult,
  NSpace,
  NText,
  useMessage,
} from 'naive-ui'
import { sortItems } from '~/composables/useDrivePrefs'
import type { FileRow, FolderRow, ShareListing } from '~~/shared/types'

definePageMeta({ layout: false })

const route = useRoute()
const message = useMessage()
const { load: loadIcons } = useIcons()
const { sortKey, sortDir } = useDrivePrefs()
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

function openFile(id: string) {
  window.open(`/api/share/${token.value}/files/${id}/url`, '_blank', 'noopener')
}

// ── upload (upload-permission links only) ───────────────────────────────────
const fileInput = ref<HTMLInputElement>()
const { enqueue, items: uploads } = useUploader()

function pickFiles() {
  fileInput.value?.click()
}

function onPicked(e: Event) {
  const input = e.target as HTMLInputElement
  if (input.files?.length && data.value) {
    enqueue(input.files, data.value.folder.id, { shareToken: token.value })
  }
  input.value = ''
}

watch(
  () => uploads.value.filter((u) => u.state === 'done').length,
  (now, before) => {
    if (now > before) refresh()
  },
)
</script>

<template>
  <div class="min-h-screen" :style="{ backgroundColor: pageBg }">
    <header class="flex items-center justify-between border-b border-line px-5 py-3">
      <BrandLogo :height="26" />
      <ThemeToggle />
    </header>

    <main class="mx-auto max-w-[1200px] px-5 pt-6 pb-16">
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

      <template v-else-if="data">
        <div class="mb-5 flex flex-wrap items-center justify-between gap-4 select-none">
          <NBreadcrumb>
            <NBreadcrumbItem @click="navigateTo(`/s/${token}`)">
              {{ data.breadcrumbs.length || !data.isRoot ? 'Shared' : data.folder.name }}
            </NBreadcrumbItem>
            <NBreadcrumbItem
              v-for="crumb in data.breadcrumbs.slice(1)"
              :key="crumb.id"
              @click="openFolder(crumb.id)"
            >
              {{ crumb.name }}
            </NBreadcrumbItem>
            <NBreadcrumbItem v-if="!data.isRoot">
              {{ data.folder.name }}
            </NBreadcrumbItem>
          </NBreadcrumb>

          <NButton v-if="canUpload" size="small" type="primary" @click="pickFiles">
            Upload
          </NButton>
        </div>

        <NEmpty
          v-if="!sortedFolders.length && !sortedFiles.length"
          :description="canUpload ? 'Nothing here yet — you can add files' : 'This folder is empty'"
          style="padding: 64px 0"
        >
          <template v-if="canUpload" #extra>
            <NButton size="small" @click="pickFiles"> Choose files </NButton>
          </template>
        </NEmpty>

        <template v-else>
          <section v-if="sortedFolders.length" class="mb-7">
            <NText depth="3" class="mb-2.5 block text-xs tracking-[0.04em] uppercase select-none">
              Folders
            </NText>
            <div class="browser-grid">
              <BrowserFolderCard
                v-for="f in sortedFolders"
                :key="f.id"
                :folder="f"
                @open="openFolder(f.id)"
              />
            </div>
          </section>

          <section v-if="sortedFiles.length" class="mb-7">
            <NText depth="3" class="mb-2.5 block text-xs tracking-[0.04em] uppercase select-none">
              Files
            </NText>
            <div class="browser-grid">
              <BrowserFileCard
                v-for="f in sortedFiles"
                :key="f.id"
                :file="f"
                :thumb-src="`/api/share/${token}/files/${f.id}/url?variant=thumb`"
                @open="openFile(f.id)"
              />
            </div>
          </section>
        </template>
      </template>
    </main>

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
