<script setup lang="ts">
import { NButton, NCard, NInput, NResult, NSpace, NText, useMessage } from 'naive-ui'

definePageMeta({ layout: false })
useHead({ title: 'Reset your password' })

const supabase = useSupabaseClient()
const config = useRuntimeConfig()
const message = useMessage()
const mode = useThemeMode()

const pageBg = computed(() => (mode.value === 'dark' ? '#131418' : '#f5f5f5'))

const email = ref('')
const sending = ref(false)
const sent = ref(false)

async function send() {
  const address = email.value.trim()
  if (!address) return

  sending.value = true
  const origin = config.public.siteUrl || window.location.origin
  const { error } = await supabase.auth.resetPasswordForEmail(address, {
    redirectTo: `${origin}/reset-password`,
  })
  sending.value = false

  /*
   * Success is claimed either way. Telling the visitor an address is unknown
   * would let anyone check which emails have accounts here — and there is
   * nothing they could usefully do with the failure anyway.
   */
  if (error) console.warn('[reset] request failed', error.message)
  else message.success('Check your inbox')
  sent.value = true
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
      <NResult
        v-if="sent"
        status="success"
        title="Check your inbox"
        :description="`If ${email.trim()} has an account, a link to set a new password is on its way. It expires in an hour.`"
      >
        <template #footer>
          <NButton size="small" @click="navigateTo('/login')"> Back to sign in </NButton>
        </template>
      </NResult>

      <NSpace v-else vertical size="large">
        <NText strong>Reset your password</NText>
        <NText depth="3" class="text-[13px]">
          Enter your email and we will send you a link to set a new one.
        </NText>
        <NInput
          v-model:value="email"
          placeholder="Email"
          autocomplete="username"
          autofocus
          :input-props="{ inputmode: 'email', type: 'email' }"
          @keydown.enter="send"
        />
        <NButton type="primary" block :loading="sending" :disabled="!email.trim()" @click="send">
          Send reset link
        </NButton>
        <NButton text size="tiny" @click="navigateTo('/login')"> Back to sign in </NButton>
      </NSpace>
    </NCard>
  </div>
</template>
