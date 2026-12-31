<script setup lang="ts">
import { NLayoutHeader } from 'naive-ui'

withDefaults(defineProps<{ home?: string | null }>(), { home: '/' })

const mode = useThemeMode()
// In the desktop app this doubles as the title bar.
const frameless = useFramelessWindow()

/*
 * Matches the flat background baked into the logo PNGs, so the artwork sits on
 * the header with no visible seam. #f5f5f5 is also naive-ui's light body colour.
 */
const headerBg = computed(() => (mode.value === 'dark' ? '#131418' : '#f5f5f5'))
</script>

<template>
  <!--
    One header for the app and the public share view. They had separate markup
    with different heights, padding and background, so following a share link
    looked like arriving at a different product.

    `home` is null for an anonymous visitor: linking the logo to /drive would
    bounce them to the login page.
  -->
  <NLayoutHeader
    bordered
    class="flex h-14 items-center px-5 max-[720px]:px-3"
    :data-tauri-drag-region="frameless ? 'deep' : undefined"
    :style="{ backgroundColor: headerBg, paddingLeft: frameless ? '96px' : undefined }"
  >
    <div class="flex w-full min-w-0 items-center justify-between gap-3">
      <NuxtLink v-if="home" :to="home" aria-label="Go home">
        <BrandLogo />
      </NuxtLink>
      <BrandLogo v-else />

      <slot />
    </div>
  </NLayoutHeader>
</template>
