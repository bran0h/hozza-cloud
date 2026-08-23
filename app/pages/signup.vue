<script setup lang="ts">
import { NAlert, NButton, NCard, NInput, NResult, NSpace, NText } from 'naive-ui'

definePageMeta({ layout: false })
useHead({ title: 'Create an account' })

const supabase = useSupabaseClient()
const config = useRuntimeConfig()
const mode = useThemeMode()
const route = useRoute()

const pageBg = computed(() => (mode.value === 'dark' ? '#131418' : '#f5f5f5'))

const MIN_LENGTH = 8

// A share link can point here with the address it was sent to prefilled.
const email = ref(typeof route.query.email === 'string' ? route.query.email : '')
const password = ref('')
const confirm = ref('')
const busy = ref(false)
const error = ref<string | null>(null)
const done = ref(false)

const problem = computed(() => {
  if (password.value && password.value.length < MIN_LENGTH) {
    return `Password must be at least ${MIN_LENGTH} characters`
  }
  if (confirm.value && confirm.value !== password.value) return 'The two passwords do not match'
  return null
})

const canSubmit = computed(
  () =>
    Boolean(email.value.trim()) &&
    password.value.length >= MIN_LENGTH &&
    confirm.value === password.value,
)

async function signUp() {
  if (!canSubmit.value) return
  busy.value = true
  error.value = null

  const origin = config.public.siteUrl || window.location.origin
  const { data, error: e } = await supabase.auth.signUp({
    email: email.value.trim(),
    password: password.value,
    options: { emailRedirectTo: `${origin}/confirm` },
  })

  busy.value = false

  if (e) {
    error.value = e.message
    return
  }

  /*
   * With confirmations on, Supabase returns a user but no session and sends the
   * email. With them off it returns a session and the account is live at once —
   * both are normal, so the outcome is decided by the session, not by guessing
   * the project's settings.
   */
  if (data.session) {
    await navigateTo('/drive', { replace: true })
    return
  }
  done.value = true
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
        v-if="done"
        status="success"
        title="Check your inbox"
        :description="`We sent a confirmation link to ${email.trim()}. Open it and you are in.`"
      >
        <template #footer>
          <NButton size="small" @click="navigateTo('/login')"> Back to sign in </NButton>
        </template>
      </NResult>

      <NSpace v-else vertical size="large">
        <NText strong>Create your account</NText>

        <NAlert type="info" :bordered="false">
          Use the address the folder was shared with — that is how access is matched.
        </NAlert>

        <NInput
          v-model:value="email"
          placeholder="Email"
          autocomplete="username"
          :input-props="{ inputmode: 'email', type: 'email' }"
        />
        <NInput
          v-model:value="password"
          type="password"
          show-password-on="click"
          placeholder="Password"
          autocomplete="new-password"
        />
        <NInput
          v-model:value="confirm"
          type="password"
          show-password-on="click"
          placeholder="Repeat the password"
          autocomplete="new-password"
          :status="problem ? 'error' : undefined"
          @keydown.enter="signUp"
        />

        <NText v-if="problem" type="error" class="text-xs">{{ problem }}</NText>
        <NText v-else depth="3" class="text-xs"> At least {{ MIN_LENGTH }} characters. </NText>

        <NButton type="primary" block :loading="busy" :disabled="!canSubmit" @click="signUp">
          Create account
        </NButton>

        <NText v-if="error" type="error" class="text-[13px]">{{ error }}</NText>

        <NButton text size="tiny" @click="navigateTo('/login')">
          Already have an account? Sign in
        </NButton>
      </NSpace>
    </NCard>
  </div>
</template>
