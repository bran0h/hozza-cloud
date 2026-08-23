<script setup lang="ts">
import { NAlert, NButton, NCard, NInput, NSpace, NSpin, NText, useMessage } from 'naive-ui'

definePageMeta({ layout: false })
useHead({ title: 'Set a new password' })

const supabase = useSupabaseClient()
const user = useSupabaseUser()
const message = useMessage()
const mode = useThemeMode()

const pageBg = computed(() => (mode.value === 'dark' ? '#131418' : '#f5f5f5'))

const MIN_LENGTH = 8

const password = ref('')
const confirm = ref('')
const saving = ref(false)

/*
 * The recovery link carries a session in the URL, which supabase-js exchanges
 * on load. Until that finishes there is nothing to update, and rendering the
 * form early invites someone to type a password into a page that cannot save
 * it.
 */
const checking = ref(true)
onMounted(async () => {
  const { data } = await supabase.auth.getSession()
  if (!data.session) {
    // Give the client a moment to process a fragment-based recovery link.
    await new Promise((r) => setTimeout(r, 1200))
  }
  checking.value = false
})

const hasSession = computed(() => Boolean(user.value))

const problem = computed(() => {
  if (password.value && password.value.length < MIN_LENGTH) {
    return `Password must be at least ${MIN_LENGTH} characters`
  }
  if (confirm.value && confirm.value !== password.value) return 'The two passwords do not match'
  return null
})

const canSave = computed(
  () => !problem.value && password.value.length >= MIN_LENGTH && confirm.value === password.value,
)

async function save() {
  if (!canSave.value) return
  saving.value = true

  const { error } = await supabase.auth.updateUser({ password: password.value })
  saving.value = false

  if (error) {
    message.error(error.message)
    return
  }
  message.success('Password updated')
  await navigateTo('/drive', { replace: true })
}
</script>

<template>
  <div
    class="flex min-h-screen flex-col items-center justify-center gap-7 p-6"
    :style="{ backgroundColor: pageBg }"
  >
    <div class="fixed top-4 right-4">
      <ThemeToggle />
    </div>
    <BrandLogo :height="38" />

    <NCard style="max-width: 380px" :bordered="true">
      <NSpace v-if="checking" vertical size="large" align="center">
        <NSpin size="medium" />
        <NText depth="3" class="text-[13px]">Checking your link…</NText>
      </NSpace>

      <NSpace v-else-if="!hasSession" vertical size="large">
        <NAlert type="warning" :bordered="false">
          This link is no longer valid. Reset links expire after an hour and can only be used once.
        </NAlert>
        <NButton block @click="navigateTo('/forgot-password')"> Request a new link </NButton>
      </NSpace>

      <NSpace v-else vertical size="large">
        <NText strong>Set a new password</NText>
        <NText depth="3" class="text-[13px]">
          Signed in as {{ user?.email }}. Choose a password of at least {{ MIN_LENGTH }} characters.
        </NText>
        <NInput
          v-model:value="password"
          type="password"
          show-password-on="click"
          placeholder="New password"
          autocomplete="new-password"
          autofocus
        />
        <NInput
          v-model:value="confirm"
          type="password"
          show-password-on="click"
          placeholder="Repeat the password"
          autocomplete="new-password"
          :status="problem ? 'error' : undefined"
          @keydown.enter="save"
        />
        <NText v-if="problem" type="error" class="text-xs">{{ problem }}</NText>
        <NButton type="primary" block :loading="saving" :disabled="!canSave" @click="save">
          Save password
        </NButton>
      </NSpace>
    </NCard>
  </div>
</template>
