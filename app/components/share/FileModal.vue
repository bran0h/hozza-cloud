<script setup lang="ts">
import {
  NAlert,
  NButton,
  NCheckbox,
  NDatePicker,
  NInput,
  NInputGroup,
  NModal,
  NSpace,
  NSpin,
  NText,
  useMessage,
} from 'naive-ui'
import { MIN_SHARE_PASSWORD } from '~/utils/shareOptions'
import { formatDateTime } from '~/utils/format'

/**
 * Sharing one file.
 *
 * A dialog of its own rather than a mode of the folder one. Half of what a
 * folder share offers is meaningless here — who may *upload* to a single file,
 * inviting a named person (which would need RLS paths the model has no folder
 * for) — and a shared component showing those anyway reads as broken.
 *
 * So: a link, an optional expiry, an optional password. Nothing else.
 */
const props = defineProps<{ fileId: string; fileName: string }>()
const show = defineModel<boolean>('show', { required: true })

const message = useMessage()
const config = useRuntimeConfig()

interface FileShare {
  id: string
  token: string | null
  expires_at: string | null
  last_accessed_at: string | null
  hasPassword: boolean
}

const link = ref<FileShare | null>(null)
const loading = ref(false)
const busy = ref(false)

const origin = computed(
  () => config.public.siteUrl || (import.meta.client ? window.location.origin : ''),
)
const url = computed(() => (link.value?.token ? `${origin.value}/s/${link.value.token}` : ''))

// ── form ────────────────────────────────────────────────────────────────────
const useExpiry = ref(false)
const expiresAt = ref<number | null>(null)
const usePassword = ref(false)
const password = ref('')

const passwordError = computed(() =>
  usePassword.value && password.value && password.value.length < MIN_SHARE_PASSWORD
    ? `Password must be at least ${MIN_SHARE_PASSWORD} characters`
    : null,
)

async function load() {
  loading.value = true
  try {
    const shares = await $fetch<FileShare[]>(`/api/files/${props.fileId}/shares`)
    link.value = shares[0] ?? null

    if (link.value) {
      useExpiry.value = Boolean(link.value.expires_at)
      expiresAt.value = link.value.expires_at ? Date.parse(link.value.expires_at) : null
      usePassword.value = link.value.hasPassword
      password.value = ''
    }
  } catch (e: any) {
    message.error(e?.data?.message ?? 'Could not load the link')
  } finally {
    loading.value = false
  }
}

watch(show, (open) => {
  if (open) load()
})

function payload() {
  return {
    expiresAt: useExpiry.value && expiresAt.value ? new Date(expiresAt.value).toISOString() : null,
    password: usePassword.value && password.value ? password.value : null,
  }
}

async function create() {
  if (passwordError.value) return message.error(passwordError.value)
  busy.value = true
  try {
    await $fetch(`/api/files/${props.fileId}/shares`, { method: 'POST', body: payload() })
    password.value = ''
    await load()
  } catch (e: any) {
    message.error(e?.data?.message ?? 'Could not create the link')
  } finally {
    busy.value = false
  }
}

async function save() {
  if (!link.value) return
  if (passwordError.value) return message.error(passwordError.value)

  busy.value = true
  try {
    await $fetch(`/api/shares/${link.value.id}`, {
      method: 'PATCH',
      body: {
        expiresAt: payload().expiresAt,
        // Omitting `password` keeps the existing one; null clears it.
        ...(usePassword.value
          ? password.value
            ? { password: password.value }
            : {}
          : { password: null }),
      },
    })
    password.value = ''
    await load()
    message.success('Link updated')
  } catch (e: any) {
    message.error(e?.data?.message ?? 'Could not update the link')
  } finally {
    busy.value = false
  }
}

async function revoke() {
  if (!link.value) return
  busy.value = true
  try {
    await $fetch(`/api/shares/${link.value.id}`, { method: 'DELETE' })
    link.value = null
    useExpiry.value = false
    expiresAt.value = null
    usePassword.value = false
    await load()
  } catch (e: any) {
    message.error(e?.data?.message ?? 'Could not stop sharing')
  } finally {
    busy.value = false
  }
}

async function copy() {
  try {
    await navigator.clipboard.writeText(url.value)
    message.success('Link copied')
  } catch {
    message.error('Could not copy — select the link and copy it manually')
  }
}
</script>

<template>
  <NModal
    v-model:show="show"
    preset="card"
    style="max-width: 480px"
    :title="link ? `Sharing “${fileName}”` : `Share “${fileName}”`"
  >
    <NSpin :show="loading">
      <NSpace vertical size="large">
        <template v-if="link">
          <NInputGroup>
            <NInput :value="url" readonly />
            <NButton type="primary" @click="copy"> Copy </NButton>
          </NInputGroup>
          <!-- Whether the link has actually been used. -->
          <NText depth="3" class="block text-xs">
            {{
              link.last_accessed_at
                ? `Last opened ${formatDateTime(link.last_accessed_at)}`
                : 'Not opened yet'
            }}
          </NText>

          <NAlert v-if="link.hasPassword" type="info" :bordered="false">
            This link asks for a password before showing the file.
          </NAlert>
        </template>
        <NText v-else depth="3" class="text-[13px]">
          Anyone with the link will be able to view and download this file. It says nothing about
          the folder it is in.
        </NText>

        <div>
          <NCheckbox v-model:checked="useExpiry"> Set an expiry date </NCheckbox>
          <NDatePicker
            v-if="useExpiry"
            v-model:value="expiresAt"
            type="datetime"
            clearable
            class="mt-2 w-full"
          />
        </div>

        <div>
          <NCheckbox v-model:checked="usePassword"> Require a password </NCheckbox>
          <NInput
            v-if="usePassword"
            v-model:value="password"
            type="password"
            show-password-on="click"
            class="mt-2"
            :status="passwordError ? 'error' : undefined"
            :placeholder="
              link?.hasPassword ? 'Leave blank to keep the current password' : 'Choose a password'
            "
          />
          <NText
            v-if="usePassword"
            :type="passwordError ? 'error' : 'default'"
            depth="3"
            class="mt-1.5 block text-xs"
          >
            {{ passwordError ?? `At least ${MIN_SHARE_PASSWORD} characters.` }}
          </NText>
        </div>

        <NSpace justify="space-between">
          <NButton v-if="link" type="error" ghost :disabled="busy" @click="revoke">
            Stop sharing
          </NButton>
          <span v-else />
          <NButton type="primary" :loading="busy" @click="link ? save() : create()">
            {{ link ? 'Save changes' : 'Create link' }}
          </NButton>
        </NSpace>
      </NSpace>
    </NSpin>
  </NModal>
</template>
