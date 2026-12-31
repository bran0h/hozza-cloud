<script setup lang="ts">
import { NButton, NCard, NInput, NSpace, NSpin, NText } from 'naive-ui'
import { isDesktopApp } from '~/utils/desktop'
import { AUTH_TIMEOUT_MS, AUTH_UNAVAILABLE, withTimeout } from '~/utils/withTimeout'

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
  // Home, not the drive: a non-admin has no drive of their own, and the
  // dashboard is the one page that makes sense for either kind of account.
  return typeof n === 'string' && n.startsWith('/') ? n : '/'
})

// the logo PNGs carry a flat background; paint the page to match so it blends
const pageBg = computed(() => (mode.value === 'dark' ? '#131418' : '#f5f5f5'))
const loading = ref(false)
const error = ref<string | null>(null)

// Both paths are shown at once. Hiding email behind a disclosure made it look
// unavailable to anyone whose account has a password rather than a Google
// identity, and they are the people most likely to need it.
const email = ref('')
const password = ref('')
const emailLoading = ref(false)

async function signInWithEmail() {
  if (!email.value.trim() || !password.value) return
  emailLoading.value = true
  error.value = null

  let e: unknown = null
  try {
    ;({ error: e } = await withTimeout(
      supabase.auth.signInWithPassword({
        email: email.value.trim(),
        password: password.value,
      }),
      AUTH_TIMEOUT_MS,
      'Sign-in',
    ))
  } catch {
    error.value = AUTH_UNAVAILABLE
    emailLoading.value = false
    return
  }

  if (e) {
    /*
     * One message for every failure, deliberately. Separating "no such account"
     * from "wrong password" turns this form into a way to discover which
     * addresses are registered.
     */
    error.value = 'That email and password do not match an account.'
    emailLoading.value = false
    return
  }
  await navigateTo(next.value, { replace: true })
}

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
    const { data } = await withTimeout(supabase.auth.getSession(), AUTH_TIMEOUT_MS, 'Session check')
    if (data.session) {
      await navigateTo(next.value, { replace: true })
      return
    }
  } catch {
    // A cookie we cannot verify because auth is unreachable is worth saying so:
    // otherwise the form just appears and the next attempt hangs too.
    error.value = AUTH_UNAVAILABLE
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
  let e: unknown = null
  try {
    ;({ error: e } = await withTimeout(
      supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          // The desktop app signs in through the system browser, because Google
          // refuses embedded webviews. That browser then hands the code back.
          redirectTo: `${config.public.siteUrl || window.location.origin}${isDesktopApp() ? '/desktop/callback' : '/confirm'}`,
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
      }),
      AUTH_TIMEOUT_MS,
      'Sign-in',
    ))
  } catch {
    error.value = AUTH_UNAVAILABLE
    loading.value = false
    return
  }

  if (e) error.value = (e as { message?: string }).message ?? AUTH_UNAVAILABLE
  // In a browser the page is on its way out and the spinner should stay. In the
  // desktop app it stays put, and the button has to work a second time.
  if (e || isDesktopApp()) loading.value = false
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
    <NCard v-if="restoring" style="max-width: 380px" :bordered="true">
      <NSpace vertical size="large" align="center">
        <NSpin size="medium" />
        <NText depth="3" style="font-size: 13px">Restoring your session…</NText>
      </NSpace>
    </NCard>

    <NCard v-else style="max-width: 380px" :bordered="true">
      <NSpace vertical justify="center" item-class="w-full" size="large">
        <NText depth="3" style="text-align: center; font-size: 13px">
          Sign in with the Google account you were invited with.
        </NText>
        <NButton type="primary" size="large" block :loading="loading" @click="signIn">
          Continue with Google
        </NButton>

        <div class="flex w-full items-center gap-3">
          <span class="bg-line h-px flex-1" />
          <NText depth="3" class="text-xs">or</NText>
          <span class="bg-line h-px flex-1" />
        </div>

        <NSpace vertical size="small" class="w-full">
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
            autocomplete="current-password"
            @keydown.enter="signInWithEmail"
          />
          <NButton
            block
            :loading="emailLoading"
            :disabled="!email.trim() || !password"
            @click="signInWithEmail"
          >
            Sign in
          </NButton>
          <NButton text block size="tiny" @click="navigateTo('/forgot-password')">
            Forgot your password?
          </NButton>
        </NSpace>

        <NText v-if="error" type="error" class="text-[13px]">
          {{ error }}
        </NText>

        <!-- Always visible: someone following a share link for the first time
             has no account yet and would never think to open the email form. -->
        <NText depth="3" class="text-center text-xs">
          Shared with you for the first time?
          <NButton text size="tiny" @click="navigateTo('/signup')"> Create an account </NButton>
        </NText>
      </NSpace>
    </NCard>
  </div>
</template>
