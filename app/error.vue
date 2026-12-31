<script setup lang="ts">
import type { NuxtError } from '#app'
import { NButton, NConfigProvider, darkTheme } from 'naive-ui'
import { themeOverrides } from '~/theme'

const props = defineProps<{ error: NuxtError }>()

/*
 * error.vue replaces app.vue entirely rather than rendering inside it, so none
 * of the naive-ui providers exist here. The config provider is re-established
 * for theming; anything needing the message or dialog providers would silently
 * do nothing on this page.
 */
const mode = useThemeMode()
const theme = computed(() => (mode.value === 'dark' ? darkTheme : null))
const pageBg = computed(() => (mode.value === 'dark' ? '#131418' : '#f5f5f5'))

const status = computed(() => props.error?.statusCode ?? 500)
const isDev = import.meta.dev

const COPY: Record<number, { title: string; detail: string }> = {
  404: {
    title: 'Nothing here',
    detail:
      'That page does not exist. A shared link may have been revoked, or the address may have a typo.',
  },
  403: {
    title: 'Not allowed',
    detail:
      'Your account cannot open this. If it was shared with you, ask whoever shared it to check the address it went to.',
  },
  410: {
    title: 'This link has expired',
    detail: 'Share links can be given an expiry date. Ask whoever sent it for a new one.',
  },
  500: {
    title: 'Something broke',
    detail: 'This one is on us, not you. Try again in a moment.',
  },
}

const copy = computed(() => COPY[status.value] ?? COPY[500]!)

useHead({ title: () => `${status.value} · ${copy.value.title}` })

/**
 * `clearError` disposes the error state before navigating; a plain navigateTo
 * would leave this page mounted over the destination.
 */
function goHome() {
  clearError({ redirect: '/drive' })
}
</script>

<template>
  <NConfigProvider :theme="theme" :theme-overrides="themeOverrides" inline-theme-disabled>
    <WindowControls />
    <div
      class="flex min-h-screen flex-col items-center justify-center gap-7 p-6 text-center"
      :style="{ backgroundColor: pageBg }"
    >
      <BrandLogo :height="34" />

      <div class="flex flex-col items-center gap-3">
        <p class="m-0 text-[64px]/none font-bold tracking-tight opacity-15">
          {{ status }}
        </p>
        <h1 class="m-0 text-xl font-semibold">
          {{ copy.title }}
        </h1>
        <p class="m-0 max-w-[380px] text-[13px]/relaxed opacity-60">
          {{ copy.detail }}
        </p>
      </div>

      <div class="flex flex-wrap items-center justify-center gap-2">
        <NButton type="primary" @click="goHome"> Go to my drive </NButton>
        <NButton quaternary @click="clearError({ redirect: '/login' })"> Sign in </NButton>
      </div>

      <!--
        The underlying message only in development. In production it can carry
        query fragments and internal identifiers that a visitor should not see.
      -->
      <pre
        v-if="isDev && error?.message"
        class="max-w-[520px] overflow-auto rounded-lg bg-gray-500/10 p-3 text-left text-xs whitespace-pre-wrap"
        >{{ error.message }}</pre>
    </div>
  </NConfigProvider>
</template>
