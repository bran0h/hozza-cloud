<script setup lang="ts">
import { NButton, NRadio, NRadioGroup, NSpace, NText } from 'naive-ui'

defineProps<{
  shares: { id: string; email: string | null; permission: 'read' | 'upload' }[]
  busy: boolean
}>()

const emit = defineEmits<{
  invite: [emails: string[], permission: 'read' | 'upload']
  revoke: [id: string]
  revokeAll: []
}>()

const emails = ref<string[]>([])
const permission = ref<'read' | 'upload'>('read')
const invites = useTemplateRef<{ flush: () => boolean }>('invites')

function submit() {
  // Commit anything still in the input before deciding there is nothing to do.
  if (invites.value && !invites.value.flush()) return
  if (!emails.value.length) return
  emit('invite', [...emails.value], permission.value)
}

// The parent clears the field only once the invites actually went through.
defineExpose({ clear: () => (emails.value = []) })
</script>

<template>
  <NSpace vertical size="large">
    <ShareEmailInvites ref="invites" v-model="emails" />

    <NRadioGroup v-model:value="permission">
      <NSpace size="small">
        <NRadio value="read"> View </NRadio>
        <NRadio value="upload"> View and upload </NRadio>
      </NSpace>
    </NRadioGroup>

    <NButton type="primary" :disabled="!emails.length" :loading="busy" @click="submit">
      Invite
    </NButton>

    <div v-if="shares.length">
      <NText depth="3" class="mb-2 block text-xs"> Shared with </NText>
      <ul class="m-0 flex list-none flex-col gap-2 p-0">
        <li v-for="s in shares" :key="s.id" class="flex items-center gap-2.5">
          <span class="min-w-0 flex-1 overflow-hidden text-[13px] text-ellipsis">{{
            s.email
          }}</span>
          <NText depth="3" class="text-xs">
            {{ s.permission === 'upload' ? 'can upload' : 'can view' }}
          </NText>
          <NButton text size="tiny" :disabled="busy" @click="emit('revoke', s.id)">
            Remove
          </NButton>
        </li>
      </ul>
    </div>

    <!--
      Removing people one by one is fiddly when the answer is "nobody".

      No way across to a public link from here: a folder shared with named
      people is shared with named people, and offering to open it to anyone
      alongside the list of who has access invites exactly the mistake this
      dialog is meant to prevent.
    -->
    <NButton v-if="shares.length" type="error" ghost :disabled="busy" @click="emit('revokeAll')">
      Stop sharing
    </NButton>
  </NSpace>
</template>
