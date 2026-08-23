<script setup lang="ts">
import { NButton, NLayout, NLayoutHeader, NSpace, NText, NTooltip } from 'naive-ui'

const user = useSupabaseUser()
const supabase = useSupabaseClient()
const mode = useThemeMode()

// Matches the flat background baked into the logo PNGs, so the artwork sits on
// the header with no visible seam. #f5f5f5 is also naive-ui's light body colour.
const headerBg = computed(() => (mode.value === 'dark' ? '#131418' : '#f5f5f5'))

const signingOut = ref(false)

async function signOut() {
  signingOut.value = true
  try {
    // 'local' clears this browser only. The default revokes every session the
    // account has anywhere, which is a surprising thing for a Sign out button
    // in one tab to do to your phone.
    await supabase.auth.signOut({ scope: 'local' })
  } catch {
    // A failed revoke must not strand someone on a page they think they left.
  } finally {
    // A full reload, not a client-side navigation: it drops every cached
    // useState and useFetch payload belonging to the previous account.
    if (import.meta.client) window.location.href = '/login'
    else await navigateTo('/login')
  }
}
</script>

<template>
  <NLayout position="absolute">
    <NLayoutHeader
      bordered
      class="flex h-14 items-center px-5 max-[720px]:px-3"
      :style="{ backgroundColor: headerBg }"
    >
      <NSpace align="center" justify="space-between" :wrap="false" class="w-full min-w-0">
        <NuxtLink to="/drive" aria-label="Go to your drive">
          <BrandLogo />
        </NuxtLink>
        <NSpace align="center" :wrap="false">
          <!-- Ahead of the actions: it identifies who you are signed in as,
               which is context for them rather than another control. -->
          <NText depth="3" class="text-[13px] max-[720px]:hidden">
            {{ user?.email }}
          </NText>

          <NTooltip :delay="400">
            <template #trigger>
              <NButton quaternary size="small" aria-label="Trash" @click="navigateTo('/trash')">
                <svg
                  viewBox="0 0 16 16"
                  width="16"
                  height="16"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path
                    d="M6.5 1.5h3a1 1 0 0 1 1 1v.5h3v1.5H2.5V3h3v-.5a1 1 0 0 1 1-1zm.5 1.5h2v-.5H7z"
                  />
                  <path
                    d="M3.5 6h9l-.62 7.1A1.5 1.5 0 0 1 10.39 14.5H5.61a1.5 1.5 0 0 1-1.49-1.4zm2.75 1.75v5h1.25v-5zm2.5 0v5H10v-5z"
                    opacity=".85"
                  />
                </svg>
              </NButton>
            </template>
            Trash
          </NTooltip>

          <ThemeToggle />

          <NTooltip :delay="400">
            <template #trigger>
              <NButton
                quaternary
                size="small"
                :loading="signingOut"
                aria-label="Sign out"
                @click="signOut"
              >
                <svg
                  v-if="!signingOut"
                  viewBox="0 0 16 16"
                  width="16"
                  height="16"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path
                    d="M6.75 2.5H4A1.5 1.5 0 0 0 2.5 4v8A1.5 1.5 0 0 0 4 13.5h2.75V12H4V4h2.75z"
                    opacity=".85"
                  />
                  <path
                    d="M10.28 4.72 9.22 5.78l1.47 1.47H6.5v1.5h4.19l-1.47 1.47 1.06 1.06L13.56 8z"
                  />
                </svg>
              </NButton>
            </template>
            {{ user?.email ? `Sign out (${user.email})` : 'Sign out' }}
          </NTooltip>
        </NSpace>
      </NSpace>
    </NLayoutHeader>
    <NLayout
      position="absolute"
      style="top: 56px"
      content-class="p-6 max-[760px]:px-3 max-[760px]:pt-3.5 max-[760px]:pb-8"
    >
      <slot />
    </NLayout>
  </NLayout>
</template>
