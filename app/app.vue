<script setup lang="ts">
import {
  NConfigProvider,
  NDialogProvider,
  NLoadingBarProvider,
  NMessageProvider,
  NNotificationProvider,
  darkTheme,
} from 'naive-ui'
import { themeOverrides } from './theme'

const mode = useThemeMode()
const theme = computed(() => (mode.value === 'dark' ? darkTheme : null))

useHead({
  titleTemplate: (t) => (t ? `${t} · hozza cloud` : 'hozza cloud'),
  htmlAttrs: { lang: 'en' },
})
</script>

<template>
  <!--
    inline-theme-disabled keeps naive-ui from stamping inline CSS vars onto every
    node. A folder grid renders hundreds of components; without it the SSR
    payload balloons.
  -->
  <NConfigProvider :theme="theme" :theme-overrides="themeOverrides" inline-theme-disabled>
    <NLoadingBarProvider>
      <NDialogProvider>
        <NNotificationProvider>
          <NMessageProvider>
            <NavigationProgress />
            <NuxtLayout>
              <NuxtPage />
            </NuxtLayout>
          </NMessageProvider>
        </NNotificationProvider>
      </NDialogProvider>
    </NLoadingBarProvider>
  </NConfigProvider>
</template>

<style>
:root {
  color-scheme: light dark;
}
html,
body,
#__nuxt {
  height: 100%;
  margin: 0;
}
body {
  font-family:
    Inter,
    -apple-system,
    BlinkMacSystemFont,
    'Segoe UI',
    Roboto,
    sans-serif;
}
</style>
