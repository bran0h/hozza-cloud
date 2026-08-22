<script setup lang="ts">
import { NButton, NLayout, NLayoutHeader, NSpace, NText } from 'naive-ui'

const user = useSupabaseUser()
const supabase = useSupabaseClient()
const mode = useThemeMode()

// Matches the flat background baked into the logo PNGs, so the artwork sits on
// the header with no visible seam. #f5f5f5 is also naive-ui's light body colour.
const headerBg = computed(() => (mode.value === 'dark' ? '#131418' : '#f5f5f5'))

async function signOut() {
  await supabase.auth.signOut()
  await navigateTo('/login')
}
</script>

<template>
  <NLayout position="absolute">
    <NLayoutHeader
      bordered
      :style="{ padding: '0 20px', height: '56px', display: 'flex', alignItems: 'center', backgroundColor: headerBg }"
    >
      <NSpace
        align="center"
        justify="space-between"
        :wrap="false"
        style="width: 100%"
      >
        <NuxtLink
          to="/drive"
          aria-label="Go to your drive"
        >
          <BrandLogo />
        </NuxtLink>
        <NSpace
          align="center"
          :wrap="false"
        >
          <ThemeToggle />
          <NText
            depth="3"
            style="font-size: 13px"
          >
            {{ user?.email }}
          </NText>
          <NButton
            quaternary
            size="small"
            @click="signOut"
          >
            Sign out
          </NButton>
        </NSpace>
      </NSpace>
    </NLayoutHeader>
    <NLayout
      position="absolute"
      style="top: 56px"
      content-style="padding: 24px"
    >
      <slot />
    </NLayout>
  </NLayout>
</template>
