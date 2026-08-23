<script setup lang="ts">
import { NSpin, NText } from 'naive-ui'

definePageMeta({ layout: false })
useHead({ title: 'Signing in' })

const user = useSupabaseUser()
const route = useRoute()
const next = computed(() => {
  const n = route.query.next
  return typeof n === 'string' && n.startsWith('/') ? n : '/drive'
})

// The OAuth code lands here; the module exchanges it and populates the user.
watchEffect(() => {
  if (user.value) navigateTo(next.value, { replace: true })
})
</script>

<template>
  <div class="grid min-h-screen place-items-center content-center gap-4">
    <NSpin size="large" />
    <NText depth="3" style="font-size: 13px"> Completing sign in… </NText>
  </div>
</template>
