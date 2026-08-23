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
    <NLayoutHeader bordered class="hdr" :style="{ backgroundColor: headerBg }">
      <NSpace align="center" justify="space-between" :wrap="false" class="hdr-inner">
        <NuxtLink to="/drive" aria-label="Go to your drive">
          <BrandLogo />
        </NuxtLink>
        <NSpace align="center" :wrap="false">
          <ThemeToggle />
          <NText depth="3" class="email">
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

<style scoped>
.hdr {
  height: 56px;
  display: flex;
  align-items: center;
  padding: 0 20px;
}
.hdr-inner {
  width: 100%;
  min-width: 0;
}
:deep(.content-inner) {
  padding: 24px;
}
@media (max-width: 760px) {
  :deep(.content-inner) {
    padding: 14px 12px 32px;
  }
}
.email {
  font-size: 13px;
}

/* The email is the first thing to go: the logo identifies the app and the
   sign-out control has to stay reachable. */
@media (max-width: 720px) {
  .hdr {
    padding: 0 12px;
  }
  .email {
    display: none;
  }
}
</style>
