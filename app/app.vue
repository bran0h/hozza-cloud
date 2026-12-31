<script setup lang="ts">
import {
  NConfigProvider,
  NDialogProvider,
  NMessageProvider,
  NNotificationProvider,
  darkTheme,
} from 'naive-ui'
import { themeOverrides } from './theme'

const mode = useThemeMode()
const theme = computed(() => (mode.value === 'dark' ? darkTheme : null))

useHead({
  titleTemplate: (t) => (t ? `${t} · hozza cloud` : 'hozza cloud'),
  htmlAttrs: {
    lang: 'en',
    // Tailwind's dark variant reads this class. Driving it from the same cookie
    // naive-ui uses keeps the two from disagreeing — and setting it during SSR
    // means no flash of the wrong theme before hydration.
    class: computed(() => (mode.value === 'dark' ? 'dark' : '')),
  },
})
</script>

<template>
  <!--
    inline-theme-disabled keeps naive-ui from stamping inline CSS vars onto every
    node. A folder grid renders hundreds of components; without it the SSR
    payload balloons.
  -->
  <NConfigProvider :theme="theme" :theme-overrides="themeOverrides" inline-theme-disabled>
    <!--
      No loading bar. The skeleton in the content area already reports the wait,
      and a second indicator across the top of the window made every navigation
      look like a full page load.
    -->
    <NDialogProvider>
      <NNotificationProvider>
        <NMessageProvider>
          <WindowControls />
          <NuxtLayout>
            <NuxtPage />
          </NuxtLayout>
        </NMessageProvider>
      </NNotificationProvider>
    </NDialogProvider>
  </NConfigProvider>
</template>
