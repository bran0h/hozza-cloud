<script setup lang="ts">
import { NButton, NCard, NSpace, NText } from 'naive-ui'

definePageMeta({ layout: false })
useHead({ title: 'Sign in' })

const supabase = useSupabaseClient()
const user = useSupabaseUser()
const config = useRuntimeConfig()
const mode = useThemeMode()
// the logo PNGs carry a flat background; paint the page to match so it blends
const pageBg = computed(() => (mode.value === 'dark' ? '#131418' : '#f5f5f5'))
const loading = ref(false)
const error = ref<string | null>(null)

// already signed in (e.g. hit /login directly) -> bounce to the drive
watchEffect(() => {
  if (user.value) navigateTo('/drive', { replace: true })
})

async function signIn() {
  loading.value = true
  error.value = null
  const { error: e } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: `${config.public.siteUrl || window.location.origin}/confirm` },
  })
  if (e) {
    error.value = e.message
    loading.value = false
  }
}
</script>

<template>
  <div
    class="wrap"
    :style="{ backgroundColor: pageBg }"
  >
    <div class="toggle">
      <ThemeToggle />
    </div>
    <BrandLogo :height="38" />
    <NCard
      style="max-width: 380px"
      :bordered="true"
    >
      <NSpace
        vertical
        size="large"
        align="center"
      >
        <NText
          depth="3"
          style="text-align: center; font-size: 13px"
        >
          Sign in with the Google account you were invited with.
        </NText>
        <NButton
          type="primary"
          size="large"
          block
          :loading="loading"
          @click="signIn"
        >
          Continue with Google
        </NButton>
        <NText
          v-if="error"
          type="error"
          style="font-size: 13px"
        >
          {{ error }}
        </NText>
      </NSpace>
    </NCard>
  </div>
</template>

<style scoped>
.toggle { position: fixed; top: 16px; right: 16px; }
.wrap {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 28px;
  padding: 24px;
}
</style>
