<script setup lang="ts">
import {
  NButton, NInput, NInputGroup, NModal, NRadio, NRadioGroup,
  NSpace, NTabPane, NTabs, NText, useMessage,
} from 'naive-ui'
import { emptyShareOptions, toSharePayload } from '~/utils/shareOptions'

const props = defineProps<{ parentId: string }>()
const show = defineModel<boolean>('show', { required: true })
const emit = defineEmits<{ created: [folder: { id: string, name: string }] }>()

const message = useMessage()
const config = useRuntimeConfig()

const name = ref('')
const busy = ref(false)

type Mode = 'private' | 'link' | 'invite'
const tab = ref<Mode>('private')
const emailInvites = useTemplateRef<{ flush: () => boolean }>('emailInvites')
const linkOptions = ref(emptyShareOptions())
const emails = ref<string[]>([])
const emailPermission = ref<'read' | 'upload'>('read')

// After creating with a link, stay open and show it — the whole point of
// configuring sharing here is to leave with the link in hand.
const createdLink = ref<string | null>(null)

const origin = computed(() =>
  config.public.siteUrl || (import.meta.client ? window.location.origin : ''))

function reset() {
  name.value = ''
  tab.value = 'private'
  linkOptions.value = emptyShareOptions()
  emails.value = []
  emailPermission.value = 'read'
  createdLink.value = null
}

watch(show, (open) => {
  if (open) reset()
})

async function create() {
  const trimmed = name.value.trim()
  if (!trimmed) return

  // Commit any address still sitting in the input. If it is malformed, stop
  // here so the error is visible rather than creating the folder without it.
  if (emailInvites.value && !emailInvites.value.flush()) {
    tab.value = 'invite'
    return
  }

  busy.value = true
  try {
    const folder = await $fetch<{ id: string, name: string }>('/api/folders', {
      method: 'POST',
      body: { parentId: props.parentId, name: trimmed },
    })

    // Sharing is best-effort: the folder exists either way, and losing the
    // whole operation because an email was malformed would be worse than
    // reporting it and letting them retry from the share dialog.
    const problems: string[] = []

    if (tab.value === 'link') {
      try {
        const share = await $fetch<{ token: string }>(`/api/folders/${folder.id}/shares`, {
          method: 'POST',
          body: { audience: 'public', ...toSharePayload(linkOptions.value) },
        })
        createdLink.value = `${origin.value}/s/${share.token}`
      }
      catch (e: any) {
        problems.push(e?.data?.message ?? 'the link could not be created')
      }
    }

    if (tab.value === 'invite' && emails.value.length) {
      try {
        await $fetch(`/api/folders/${folder.id}/shares`, {
          method: 'POST',
          body: { audience: 'email', emails: emails.value, permission: emailPermission.value },
        })
      }
      catch (e: any) {
        problems.push(e?.data?.message ?? 'the invitations could not be sent')
      }
    }

    emit('created', folder)

    if (problems.length) {
      message.warning(`Folder created, but ${problems.join(' and ')}.`)
    }
    if (!createdLink.value) {
      show.value = false
    }
  }
  catch (e: any) {
    message.error(e?.data?.message ?? 'Could not create the folder')
  }
  finally {
    busy.value = false
  }
}

async function copyLink() {
  if (!createdLink.value) return
  try {
    await navigator.clipboard.writeText(createdLink.value)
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
    style="max-width: 480px"
    :title="createdLink ? 'Folder created' : 'New folder'"
  >
    <!-- ── after creation, when a link was requested ───────────────── -->
    <NSpace
      v-if="createdLink"
      vertical
      size="large"
    >
      <NText
        depth="3"
        class="muted"
      >
        “{{ name }}” is ready. Anyone with this link can open it.
      </NText>
      <NInputGroup>
        <NInput
          :value="createdLink"
          readonly
        />
        <NButton
          type="primary"
          @click="copyLink"
        >
          Copy
        </NButton>
      </NInputGroup>
      <NSpace justify="end">
        <NButton @click="show = false">
          Done
        </NButton>
      </NSpace>
    </NSpace>

    <!-- ── the form ────────────────────────────────────────────────── -->
    <NSpace
      v-else
      vertical
      size="large"
    >
      <NInput
        v-model:value="name"
        placeholder="Folder name"
        autofocus
        @keydown.enter="create"
      />

      <NTabs
        v-model:value="tab"
        type="segment"
        size="small"
        animated
      >
        <NTabPane
          name="private"
          tab="Private"
        >
          <NText
            depth="3"
            class="pane muted"
          >
            Only you can see this folder. You can share it later from its
            Share menu.
          </NText>
        </NTabPane>

        <NTabPane
          name="link"
          tab="Share by link"
        >
          <div class="pane">
            <ShareOptionsFields v-model="linkOptions" />
          </div>
        </NTabPane>

        <NTabPane
          name="invite"
          tab="Share by invite"
        >
          <NSpace
            vertical
            size="large"
            class="pane"
          >
            <ShareEmailInvites
              ref="emailInvites"
              v-model="emails"
            />
            <div v-if="emails.length">
              <NText
                depth="3"
                class="lbl"
              >
                They can
              </NText>
              <NRadioGroup v-model:value="emailPermission">
                <NSpace size="small">
                  <NRadio value="read">
                    View and download
                  </NRadio>
                  <NRadio value="upload">
                    View, download and upload
                  </NRadio>
                </NSpace>
              </NRadioGroup>
            </div>
          </NSpace>
        </NTabPane>
      </NTabs>

      <NSpace justify="end">
        <NButton
          :disabled="busy"
          @click="show = false"
        >
          Cancel
        </NButton>
        <NButton
          type="primary"
          :loading="busy"
          :disabled="!name.trim()"
          @click="create"
        >
          Create
        </NButton>
      </NSpace>
    </NSpace>
  </NModal>
</template>

<style scoped>
.lbl { display: block; font-size: 12px; margin-bottom: 8px; }
.muted { font-size: 13px; }
.pane { display: block; padding-top: 14px; }
</style>
