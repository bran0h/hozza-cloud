<script setup lang="ts">
import {
  NAlert, NButton, NInput, NInputGroup,
  NModal, NRadio, NRadioGroup, NSpace, NSpin, NTabPane, NTabs, NText, useMessage,
} from 'naive-ui'

const props = defineProps<{ folderId: string, folderName: string }>()
const show = defineModel<boolean>('show', { required: true })

const message = useMessage()
const config = useRuntimeConfig()

interface Share {
  id: string
  audience: 'public' | 'email'
  email: string | null
  token: string | null
  permission: 'read' | 'upload'
  expires_at: string | null
  hasPassword: boolean
}

const shares = ref<Share[]>([])
const loading = ref(false)
const busy = ref(false)

const publicShare = computed(() => shares.value.find(s => s.audience === 'public') ?? null)
const emailShares = computed(() => shares.value.filter(s => s.audience === 'email'))

const origin = computed(() =>
  config.public.siteUrl || (import.meta.client ? window.location.origin : ''))
const publicUrl = computed(() =>
  publicShare.value ? `${origin.value}/s/${publicShare.value.token}` : '')

// ── form state ──────────────────────────────────────────────────────────────
const options = ref(emptyShareOptions())
const emails = ref<string[]>([])
const emailInvites = useTemplateRef<{ flush: () => boolean }>('emailInvites')
const emailPermission = ref<'read' | 'upload'>('read')

async function load() {
  loading.value = true
  try {
    shares.value = await $fetch<Share[]>(`/api/folders/${props.folderId}/shares`)
    const p = publicShare.value
    if (p) {
      options.value = {
        permission: p.permission,
        useExpiry: Boolean(p.expires_at),
        expiresAt: p.expires_at ? Date.parse(p.expires_at) : null,
        usePassword: p.hasPassword,
        password: '',
      }
    }
  }
  catch (e: any) {
    message.error(e?.data?.message ?? 'Could not load sharing settings')
  }
  finally {
    loading.value = false
  }
}

watch(show, (open) => {
  if (open) load()
})

async function createPublicLink() {
  busy.value = true
  try {
    await $fetch(`/api/folders/${props.folderId}/shares`, {
      method: 'POST',
      body: { audience: 'public', ...toSharePayload(options.value) },
    })
    options.value.password = ''
    await load()
  }
  catch (e: any) {
    message.error(e?.data?.message ?? 'Could not create the link')
  }
  finally {
    busy.value = false
  }
}

async function updatePublicLink() {
  if (!publicShare.value) return
  busy.value = true
  try {
    await $fetch(`/api/shares/${publicShare.value.id}`, {
      method: 'PATCH',
      body: {
        permission: options.value.permission,
        expiresAt: toSharePayload(options.value).expiresAt,
        // Omitting `password` leaves the existing one alone; null clears it.
        ...(options.value.usePassword
          ? (options.value.password ? { password: options.value.password } : {})
          : { password: null }),
      },
    })
    options.value.password = ''
    await load()
    message.success('Link updated')
  }
  catch (e: any) {
    message.error(e?.data?.message ?? 'Could not update the link')
  }
  finally {
    busy.value = false
  }
}

async function revoke(id: string) {
  busy.value = true
  try {
    await $fetch(`/api/shares/${id}`, { method: 'DELETE' })
    await load()
  }
  catch (e: any) {
    message.error(e?.data?.message ?? 'Could not revoke')
  }
  finally {
    busy.value = false
  }
}

async function inviteEmails() {
  // Commit anything still in the input before deciding there is nothing to do.
  if (emailInvites.value && !emailInvites.value.flush()) return
  if (!emails.value.length) return
  busy.value = true
  try {
    await $fetch(`/api/folders/${props.folderId}/shares`, {
      method: 'POST',
      body: { audience: 'email', emails: emails.value, permission: emailPermission.value },
    })
    emails.value = []
    await load()
    message.success('Invited')
  }
  catch (e: any) {
    message.error(e?.data?.message ?? 'Could not invite')
  }
  finally {
    busy.value = false
  }
}

async function copyLink() {
  try {
    await navigator.clipboard.writeText(publicUrl.value)
    message.success('Link copied')
  }
  catch {
    message.error('Could not copy — select the link and copy it manually')
  }
}
</script>

<template>
  <NModal
    v-model:show="show"
    preset="card"
    style="max-width: 540px"
    :title="`Share “${folderName}”`"
  >
    <NSpin :show="loading">
      <NTabs
        type="line"
        animated
      >
        <!-- ── public link ───────────────────────────────────────────── -->
        <NTabPane
          name="link"
          tab="Share link"
        >
          <NSpace
            vertical
            size="large"
          >
            <template v-if="publicShare">
              <NInputGroup>
                <NInput
                  :value="publicUrl"
                  readonly
                />
                <NButton
                  type="primary"
                  @click="copyLink"
                >
                  Copy
                </NButton>
              </NInputGroup>
              <NAlert
                v-if="publicShare.hasPassword"
                type="info"
                :bordered="false"
              >
                This link asks for a password before showing anything.
              </NAlert>
            </template>
            <NText
              v-else
              depth="3"
              style="font-size: 13px"
            >
              Anyone with the link will be able to open this folder.
            </NText>

            <ShareOptionsFields
              v-model="options"
              :password-placeholder="publicShare?.hasPassword
                ? 'Leave blank to keep the current password'
                : 'Choose a password'"
            />

            <NSpace justify="space-between">
              <NButton
                v-if="publicShare"
                type="error"
                ghost
                :disabled="busy"
                @click="revoke(publicShare.id)"
              >
                Revoke link
              </NButton>
              <span v-else />
              <NButton
                type="primary"
                :loading="busy"
                @click="publicShare ? updatePublicLink() : createPublicLink()"
              >
                {{ publicShare ? 'Save changes' : 'Create link' }}
              </NButton>
            </NSpace>
          </NSpace>
        </NTabPane>

        <!-- ── people ────────────────────────────────────────────────── -->
        <NTabPane
          name="people"
          tab="Share by email"
        >
          <NSpace
            vertical
            size="large"
          >
            <ShareEmailInvites
              ref="emailInvites"
              v-model="emails"
            />

            <NRadioGroup v-model:value="emailPermission">
              <NSpace size="small">
                <NRadio value="read">
                  View
                </NRadio>
                <NRadio value="upload">
                  View and upload
                </NRadio>
              </NSpace>
            </NRadioGroup>

            <NButton
              type="primary"
              :disabled="!emails.length"
              :loading="busy"
              @click="inviteEmails"
            >
              Invite
            </NButton>

            <div v-if="emailShares.length">
              <NText
                depth="3"
                class="lbl"
              >
                Shared with
              </NText>
              <ul class="people">
                <li
                  v-for="s in emailShares"
                  :key="s.id"
                >
                  <span class="who">{{ s.email }}</span>
                  <NText
                    depth="3"
                    style="font-size: 12px"
                  >
                    {{ s.permission === 'upload' ? 'can upload' : 'can view' }}
                  </NText>
                  <NButton
                    text
                    size="tiny"
                    :disabled="busy"
                    @click="revoke(s.id)"
                  >
                    Remove
                  </NButton>
                </li>
              </ul>
            </div>
          </NSpace>
        </NTabPane>
      </NTabs>
    </NSpin>
  </NModal>
</template>

<style scoped>
.lbl { display: block; font-size: 12px; margin-bottom: 8px; }
.people { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.people li { display: flex; align-items: center; gap: 10px; }
.who { flex: 1; font-size: 13px; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
</style>
