<script setup lang="ts">
import { NAlert, NButton, NInput, NInputGroup, NSpace, NText } from 'naive-ui'
import { formatDateTime } from '~/utils/format'
import type { ShareOptions } from '~/utils/shareOptions'

const props = defineProps<{
  /** The live public link, or null when none has been created yet. */
  share: { id: string; hasPassword: boolean; last_accessed_at?: string | null } | null
  url: string
  busy: boolean
}>()

const options = defineModel<ShareOptions>({ required: true })

const emit = defineEmits<{
  save: []
  create: []
  revoke: [id: string]
  copy: []
}>()

// A ternary inside emit() collapses the two event names into a union TypeScript
// will not accept, so the branch lives here instead.
function submit() {
  if (props.share) emit('save')
  else emit('create')
}
</script>

<template>
  <NSpace vertical size="large">
    <template v-if="share">
      <NInputGroup>
        <NInput :value="url" readonly />
        <NButton type="primary" @click="emit('copy')"> Copy </NButton>
      </NInputGroup>
      <!-- "Sent it — did they open it?" is what a share dialog is opened to
           answer, and the column recording it was never written until now. -->
      <NText depth="3" class="block text-xs">
        {{
          share.last_accessed_at
            ? `Last opened ${formatDateTime(share.last_accessed_at)}`
            : 'Not opened yet'
        }}
      </NText>

      <NAlert v-if="share.hasPassword" type="info" :bordered="false">
        This link asks for a password before showing anything.
      </NAlert>
    </template>
    <NText v-else depth="3" class="text-[13px]">
      Anyone with the link will be able to open this folder.
    </NText>

    <ShareOptionsFields
      v-model="options"
      :password-placeholder="
        share?.hasPassword ? 'Leave blank to keep the current password' : 'Choose a password'
      "
    />

    <NSpace justify="space-between">
      <NButton v-if="share" type="error" ghost :disabled="busy" @click="emit('revoke', share.id)">
        Stop sharing
      </NButton>
      <span v-else />
      <NButton type="primary" :loading="busy" @click="submit">
        {{ share ? 'Save changes' : 'Create link' }}
      </NButton>
    </NSpace>
  </NSpace>
</template>
