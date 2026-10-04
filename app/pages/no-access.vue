<script setup lang="ts">
import { NButton, NCard, NSpace, NText } from 'naive-ui'

definePageMeta({ layout: false })
useHead({ title: 'No access' })

const supabase = useSupabaseClient()
const mode = useThemeMode()
const { profile, load, refresh } = useProfile()

const pageBg = computed(() => (mode.value === 'dark' ? '#131418' : '#f5f5f5'))
const checking = ref(false)
const signingOut = ref(false)

// Arriving here with access (an old link, a role granted a minute ago) should not strand anyone.
onMounted(async () => {
  const p = await load()
  if (p?.cloudAccess) await navigateTo('/', { replace: true })
})

async function recheck() {
  checking.value = true
  try {
    const p = await refresh()
    if (p?.cloudAccess) await navigateTo('/', { replace: true })
  } finally {
    checking.value = false
  }
}

async function signOut() {
  signingOut.value = true
  try {
    await supabase.auth.signOut({ scope: 'local' })
  } catch {
    // A failed revoke must not strand someone on a page they think they left.
  } finally {
    // A full reload drops every cached payload belonging to this account.
    window.location.href = '/login'
  }
}
</script>

<template>
  <div class="grid min-h-screen place-items-center px-4" :style="{ background: pageBg }">
    <!-- Width goes on a plain wrapper: .n-card declares its own, so utilities on it are dead. -->
    <div class="w-full max-w-sm">
      <NCard :bordered="false" size="large">
        <h1 class="m-0 mb-2 text-lg font-semibold">No access yet</h1>
        <NText depth="3" class="block text-sm">
          <template v-if="profile?.email">
            <strong>{{ profile.email }}</strong> is signed in, but
          </template>
          <template v-else>This account</template>
          does not have access to hozza-cloud. Ask an admin to give it the
          <code>cloud</code> role, then check again.
        </NText>
        <NSpace class="mt-5">
          <NButton type="primary" :loading="checking" @click="recheck">Check again</NButton>
          <NButton quaternary :loading="signingOut" @click="signOut">Sign out</NButton>
        </NSpace>
      </NCard>
    </div>
  </div>
</template>
