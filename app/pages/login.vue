<script setup lang="ts">
import { NButton, NCard, NSpace, NSpin, NText } from 'naive-ui'

definePageMeta({ layout: false })
useHead({ title: 'Sign in' })

const supabase = useSupabaseClient()
const user = useSupabaseUser()
const config = useRuntimeConfig()
const mode = useThemeMode()
const route = useRoute()
/** Where to land after signing in; the guard puts it on the query string. */
const next = computed(() => {
  const n = route.query.next
  return typeof n === 'string' && n.startsWith('/') ? n : '/drive'
})

// the logo PNGs carry a flat background; paint the page to match so it blends
const pageBg = computed(() => (mode.value === 'dark' ? '#131418' : '#f5f5f5'))
const loading = ref(false)
const error = ref<string | null>(null)

/**
 * Is there a Supabase session cookie on this request?
 *
 * @supabase/ssr stores the session in a readable (non-httpOnly) cookie named
 * `sb-<ref>-auth-token`, chunked with `.0`, `.1` suffixes when it is large.
 */
function hasAuthCookie(): boolean {
  const raw = import.meta.server ? (useRequestHeaders(['cookie']).cookie ?? '') : document.cookie
  return /(?:^|;\s*)sb-[^=;]*-auth-token(?:\.\d+)?=/.test(raw)
}

/**
 * Show a restoring state instead of the sign-in form when a session cookie is
 * present but the session has not resolved yet.
 *
 * On a hard reload with an expired access token, the auth middleware bounces to
 * /login, the client then refreshes the token and bounces back. Without this the
 * user watches a fully rendered "Sign in with Google" page for the two or three
 * seconds that takes, which reads as being logged out.
 */
const restoring = ref(hasAuthCookie())

onMounted(async () => {
  if (!restoring.value) return

  // A cookie that never resolves (revoked, corrupt, wrong project) must not
  // strand anyone on a spinner — fall back to the form.
  const timeout = setTimeout(() => {
    restoring.value = false
  }, 6000)

  try {
    const { data } = await supabase.auth.getSession()
    if (data.session) {
      await navigateTo(next.value, { replace: true })
      return
    }
  } catch {
    // fall through to the form
  } finally {
    clearTimeout(timeout)
  }
  restoring.value = false
})

// Also covers the session arriving later, e.g. a refresh completing after mount.
watchEffect(() => {
  if (user.value) navigateTo(next.value, { replace: true })
})

async function signIn() {
  loading.value = true
  error.value = null
  const { error: e } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: `${config.public.siteUrl || window.location.origin}/confirm`,
      /*
       * Signing out clears our session, not Google's. Without an explicit
       * prompt Google sees its own session, silently reuses that account and
       * returns immediately — so "Sign out" then "Sign in" lands you back in
       * the account you just left, with no way to pick another.
       *
       * `select_account` always shows the chooser. It is not `consent`, which
       * would also re-ask for permissions that were already granted.
       */
      queryParams: { prompt: 'select_account' },
    },
  })
  if (e) {
    error.value = e.message
    loading.value = false
  }
}
</script>

<template>
  <div class="wrap" :style="{ backgroundColor: pageBg }">
    <div class="toggle">
      <ThemeToggle />
    </div>
    <BrandLogo :height="38" />
    <NCard v-if="restoring" style="max-width: 380px" :bordered="true">
      <NSpace vertical size="large" align="center">
        <NSpin size="medium" />
        <NText depth="3" style="font-size: 13px">Restoring your session…</NText>
      </NSpace>
    </NCard>

    <NCard v-else style="max-width: 380px" :bordered="true">
      <NSpace vertical size="large" align="center">
        <NText depth="3" style="text-align: center; font-size: 13px">
          Sign in with the Google account you were invited with.
        </NText>
        <NButton type="primary" size="large" block :loading="loading" @click="signIn">
          Continue with Google
        </NButton>
        <NText v-if="error" type="error" style="font-size: 13px">
          {{ error }}
        </NText>
      </NSpace>
    </NCard>
  </div>
</template>

<style scoped>
.toggle {
  position: fixed;
  top: 16px;
  right: 16px;
}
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
