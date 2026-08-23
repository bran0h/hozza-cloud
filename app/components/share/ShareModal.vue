<script setup lang="ts">
import { NModal, NSpin, NTabPane, NTabs, NText, useMessage } from 'naive-ui'

const props = defineProps<{ folderId: string; folderName: string }>()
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
/*
 * Nothing is decided until the shares are in. Rendering before that shows the
 * pick-a-kind tabs for a beat on a folder that is already shared, which is the
 * very thing the dialog is meant to stop offering.
 */
const loaded = ref(false)
const busy = ref(false)

const publicShare = computed(() => shares.value.find((s) => s.audience === 'public') ?? null)
const emailShares = computed(() => shares.value.filter((s) => s.audience === 'email'))

const origin = computed(
  () => config.public.siteUrl || (import.meta.client ? window.location.origin : ''),
)
const publicUrl = computed(() =>
  publicShare.value ? `${origin.value}/s/${publicShare.value.token}` : '',
)

const hasLink = computed(() => Boolean(publicShare.value))
const hasPeople = computed(() => emailShares.value.length > 0)

/*
 * Once a folder is shared one way, offering a tab strip to pick a way to share
 * it reads as "share it again". The kind is already decided, so the dialog
 * drops the picker and manages that kind directly.
 *
 * Both kinds at once, or neither, is the only case where a choice is real.
 * `alsoAdd` is the deliberate escape hatch: adding the other kind stays
 * possible, it just isn't what the dialog opens on.
 */
const alsoAdd = ref(false)
const singleKind = computed<'link' | 'people' | null>(() => {
  if (alsoAdd.value) return null
  if (hasLink.value && !hasPeople.value) return 'link'
  if (hasPeople.value && !hasLink.value) return 'people'
  return null
})

const tab = ref<'link' | 'people'>('link')

/** Reveals the other kind of share, which the dialog does not offer up front. */
function alsoShareAs(kind: 'link' | 'people') {
  alsoAdd.value = true
  tab.value = kind
}
watch(singleKind, (kind) => {
  if (kind) tab.value = kind
})

const title = computed(() =>
  hasLink.value || hasPeople.value
    ? `Sharing “${props.folderName}”`
    : `Share “${props.folderName}”`,
)

const subtitle = computed(() => {
  if (singleKind.value === 'link') return 'Shared with a link'
  if (singleKind.value !== 'people') return ''
  const n = emailShares.value.length
  return `Shared with ${n} ${n === 1 ? 'person' : 'people'}`
})

// A dialog reopened later must not inherit the last visit's escape hatch.
watch(show, (open) => {
  if (!open) alsoAdd.value = false
})

// ── form state ──────────────────────────────────────────────────────────────
const options = ref(emptyShareOptions())
const peoplePanel = useTemplateRef<{ clear: () => void }>('peoplePanel')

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
    if (singleKind.value) tab.value = singleKind.value
    else if (hasPeople.value && !hasLink.value) tab.value = 'people'
  } catch (e: any) {
    message.error(e?.data?.message ?? 'Could not load sharing settings')
  } finally {
    loading.value = false
    loaded.value = true
  }
}

/*
 * `immediate`, because the page mounts this dialog with `v-if` at the moment it
 * opens it: `show` is already true on the first render, so a plain watcher
 * never sees a transition and the first open loads nothing at all — no existing
 * link, no invitees, and the tab strip of an unshared folder.
 */
watch(
  show,
  (open) => {
    if (open) load()
  },
  { immediate: true },
)

// Sharing a different folder without closing in between.
watch(
  () => props.folderId,
  () => {
    loaded.value = false
    shares.value = []
    if (show.value) load()
  },
)

async function createPublicLink() {
  const problem = validateShareOptions(options.value)
  if (problem) {
    message.error(problem)
    return
  }

  busy.value = true
  try {
    await $fetch(`/api/folders/${props.folderId}/shares`, {
      method: 'POST',
      body: { audience: 'public', ...toSharePayload(options.value) },
    })
    options.value.password = ''
    await load()
  } catch (e: any) {
    message.error(e?.data?.message ?? 'Could not create the link')
  } finally {
    busy.value = false
  }
}

async function updatePublicLink() {
  const problem = validateShareOptions(options.value)
  if (problem) {
    message.error(problem)
    return
  }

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
          ? options.value.password
            ? { password: options.value.password }
            : {}
          : { password: null }),
      },
    })
    options.value.password = ''
    await load()
    message.success('Link updated')
  } catch (e: any) {
    message.error(e?.data?.message ?? 'Could not update the link')
  } finally {
    busy.value = false
  }
}

async function revoke(id: string) {
  busy.value = true
  try {
    await $fetch(`/api/shares/${id}`, { method: 'DELETE' })
    await load()
  } catch (e: any) {
    message.error(e?.data?.message ?? 'Could not revoke')
  } finally {
    busy.value = false
  }
}

/** "Stop sharing" for invites: everyone at once, rather than one Remove each. */
async function revokeAllEmails() {
  busy.value = true
  try {
    await Promise.all(
      emailShares.value.map((s) => $fetch(`/api/shares/${s.id}`, { method: 'DELETE' })),
    )
    await load()
  } catch (e: any) {
    message.error(e?.data?.message ?? 'Could not stop sharing')
  } finally {
    busy.value = false
  }
}

async function inviteEmails(list: string[], permission: 'read' | 'upload') {
  busy.value = true
  try {
    const res = await $fetch<{ emailed: number; notEmailed: string[] }>(
      `/api/folders/${props.folderId}/shares`,
      {
        method: 'POST',
        body: { audience: 'email', emails: list, permission },
      },
    )
    const count = list.length
    peoplePanel.value?.clear()
    await load()

    // Access is granted either way; only the notification is uncertain, and the
    // owner needs to know whether to pass the link on themselves.
    if (res.emailed === count) message.success('Invited — they have been emailed')
    else if (res.emailed > 0) message.warning(`Invited. ${res.emailed} of ${count} were emailed.`)
    else message.warning('Invited, but no email could be sent — send them the link yourself')
  } catch (e: any) {
    message.error(e?.data?.message ?? 'Could not invite')
  } finally {
    busy.value = false
  }
}

async function copyLink() {
  try {
    await navigator.clipboard.writeText(publicUrl.value)
    message.success('Link copied')
  } catch {
    message.error('Could not copy — select the link and copy it manually')
  }
}
</script>

<template>
  <NModal v-model:show="show" preset="card" style="max-width: 540px" :title="title">
    <NSpin :show="loading">
      <!-- Reserves the dialog's height so it does not snap open. -->
      <div v-if="!loaded" class="min-h-40" />
      <template v-else>
        <NText v-if="subtitle" depth="3" class="mb-3 block text-xs">
          {{ subtitle }}
        </NText>

        <!--
        With the kind of sharing already settled there is nothing to switch
        between, so the tab strip is not rendered at all. Hiding it with CSS is
        not enough: naive-ui injects its own rules at runtime, after the
        stylesheet, so a `hidden` utility loses and one lonely tab survives.
      -->
        <ShareLinkPanel
          v-if="singleKind === 'link'"
          v-model="options"
          :share="publicShare"
          :url="publicUrl"
          :busy="busy"
          @create="createPublicLink"
          @save="updatePublicLink"
          @revoke="revoke"
          @copy="copyLink"
        />

        <SharePeoplePanel
          v-else-if="singleKind === 'people'"
          ref="peoplePanel"
          :shares="emailShares"
          :busy="busy"
          offer-link
          @invite="inviteEmails"
          @revoke="revoke"
          @revoke-all="revokeAllEmails"
          @add-link="alsoShareAs('link')"
        />

        <NTabs v-else v-model:value="tab" type="line" animated>
          <NTabPane name="link" tab="Share link">
            <ShareLinkPanel
              v-model="options"
              :share="publicShare"
              :url="publicUrl"
              :busy="busy"
              @create="createPublicLink"
              @save="updatePublicLink"
              @revoke="revoke"
              @copy="copyLink"
            />
          </NTabPane>

          <NTabPane name="people" tab="Share by email">
            <SharePeoplePanel
              ref="peoplePanel"
              :shares="emailShares"
              :busy="busy"
              @invite="inviteEmails"
              @revoke="revoke"
              @revoke-all="revokeAllEmails"
            />
          </NTabPane>
        </NTabs>
      </template>
    </NSpin>
  </NModal>
</template>
