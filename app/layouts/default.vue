<script setup lang="ts">
import { NButton, NLayout, NLayoutHeader, NSpace, NText } from 'naive-ui'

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
          <NButton quaternary size="small" @click="navigateTo('/trash')"> Trash </NButton>
          <ThemeToggle />
          <NText depth="3" class="text-[13px] max-[720px]:hidden">
            {{ user?.email }}
          </NText>
          <NButton quaternary size="small" :loading="signingOut" @click="signOut">
            Sign out
          </NButton>
        </NSpace>
      </NSpace>
    </NLayoutHeader>
    <NLayout position="absolute" style="top: 56px" class="content" content-class="content-inner">
      <slot />
    </NLayout>
  </NLayout>
</template>
