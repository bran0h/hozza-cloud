<script setup lang="ts">
import { NButton, NLayout, NSpace, NTooltip } from 'naive-ui'

const user = useSupabaseUser()
const supabase = useSupabaseClient()

// The role is not in the session, so the admin entry point cannot be decided
// until the profile lands. Non-blocking: the header renders without it.
const { isAdmin, profile, load: loadProfile } = useProfile()
onMounted(() => {
  void loadProfile()
})

// An account without the `cloud` role can sign in but has nothing to see here. The
// session is fine, so it gets an explanation rather than a wall of failed requests.
watch(profile, (p) => {
  if (p && p.cloudAccess === false) void navigateTo('/no-access', { replace: true })
})

const search = useSearchOverlay()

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

const menuOpen = ref(false)

const menuItems = computed(() => [
  { label: 'Home', run: () => navigateTo('/') },
  // Only admins have a drive; everyone else gets the page that is theirs.
  ...(isAdmin.value
    ? [{ label: 'My Drive', run: () => navigateTo('/drive') }]
    : [{ label: 'Shared with me', run: () => navigateTo('/shared') }]),
  { label: 'Photos', run: () => navigateTo('/photos') },
  { label: 'Search', run: () => search.show() },
  ...(isAdmin.value ? [{ label: 'Admin', run: () => navigateTo('/admin') }] : []),
  { label: 'Trash', run: () => navigateTo('/trash') },
  { label: 'Sign out', run: () => signOut(), loading: signingOut.value },
])

// ⌘ on a Mac, Ctrl elsewhere — naming the wrong key is worse than naming none.
const searchShortcut = computed(() => {
  if (!import.meta.client) return 'Ctrl K'
  return /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent) ? '⌘K' : 'Ctrl K'
})
</script>

<template>
  <NLayout position="absolute">
    <AppHeader>
      <!-- Five icon buttons and an email do not fit a phone header: below
             720px they all move into the drawer. -->
      <AppMenuButton @open="menuOpen = true" />

      <div class="min-w-0 max-[720px]:hidden">
        <NSpace align="center" :wrap="false">
          <!-- Ahead of the actions: it identifies who you are signed in as,
                 which is context for them rather than another control. -->
          <span class="block max-w-[220px] truncate text-[13px] opacity-60">
            {{ user?.email }}
          </span>

          <!-- Context about the account, like the address beside it. -->
          <StorageMeter />

          <!-- The logo goes home now, so the drive needs its own way in from
               every other page. -->
          <NTooltip :delay="400">
            <template #trigger>
              <NButton
                quaternary
                size="small"
                :aria-label="isAdmin ? 'My Drive' : 'Shared with me'"
                @click="navigateTo(isAdmin ? '/drive' : '/shared')"
              >
                <svg
                  viewBox="0 0 16 16"
                  width="16"
                  height="16"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path
                    d="M1.5 4A1.5 1.5 0 0 1 3 2.5h3.1L7.4 4H13A1.5 1.5 0 0 1 14.5 5.5v6A1.5 1.5 0 0 1 13 13H3a1.5 1.5 0 0 1-1.5-1.5z"
                  />
                </svg>
              </NButton>
            </template>
            {{ isAdmin ? 'My Drive' : 'Shared with me' }}
          </NTooltip>

          <NTooltip :delay="400">
            <template #trigger>
              <NButton quaternary size="small" aria-label="Photos" @click="navigateTo('/photos')">
                <svg
                  viewBox="0 0 16 16"
                  width="16"
                  height="16"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path
                    d="M2 4.5A1.5 1.5 0 0 1 3.5 3h9A1.5 1.5 0 0 1 14 4.5v7A1.5 1.5 0 0 1 12.5 13h-9A1.5 1.5 0 0 1 2 11.5zm1.5 0v5.19l2.4-2.4 2.6 2.6 1.9-1.9 2.1 2.1V4.5z"
                  />
                  <circle cx="5.75" cy="6.25" r="1" />
                </svg>
              </NButton>
            </template>
            Photos
          </NTooltip>

          <NTooltip :delay="400">
            <template #trigger>
              <NButton quaternary size="small" aria-label="Search" @click="search.show()">
                <svg
                  viewBox="0 0 16 16"
                  width="16"
                  height="16"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path
                    d="M10.44 9.38a4.25 4.25 0 1 0-1.06 1.06l3.09 3.09 1.06-1.06zM4 6.75a2.75 2.75 0 1 1 5.5 0 2.75 2.75 0 0 1-5.5 0z"
                  />
                </svg>
              </NButton>
            </template>
            Search ({{ searchShortcut }})
          </NTooltip>

          <NTooltip v-if="isAdmin" :delay="400">
            <template #trigger>
              <NButton quaternary size="small" aria-label="Admin" @click="navigateTo('/admin')">
                <svg
                  viewBox="0 0 16 16"
                  width="16"
                  height="16"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path
                    d="M8 5.25a2.75 2.75 0 1 0 0 5.5 2.75 2.75 0 0 0 0-5.5zm0 1.5a1.25 1.25 0 1 1 0 2.5 1.25 1.25 0 0 1 0-2.5z"
                  />
                  <path
                    d="m6.9 1.5 2.2.001.28 1.53c.35.13.68.32.98.55l1.46-.53 1.1 1.9-1.18 1.02c.04.18.06.36.06.55s-.02.37-.06.55l1.18 1.02-1.1 1.9-1.46-.53c-.3.23-.63.42-.98.55L9.1 14.5H6.9l-.28-1.53a4 4 0 0 1-.98-.55l-1.46.53-1.1-1.9 1.18-1.02a3.7 3.7 0 0 1 0-1.1L3.08 6.95l1.1-1.9 1.46.53c.3-.23.63-.42.98-.55z"
                    opacity=".55"
                  />
                </svg>
              </NButton>
            </template>
            Admin
          </NTooltip>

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
      </div>
    </AppHeader>
    <!-- One list, so a new action cannot be added to the header and forgotten
         on mobile. -->
    <AppNavDrawer v-model:show="menuOpen" :items="menuItems" :email="user?.email" />

    <SearchOverlay />

    <NLayout
      position="absolute"
      style="top: 56px"
      content-class="p-6 max-[760px]:px-3 max-[760px]:pt-3.5 max-[760px]:pb-8"
    >
      <!--
        One content width for every page, set here rather than per page.
        The dashboard, the drive and the shared list each had their own — 1100,
        none and 900 — so the content jumped as you moved between them. 1200
        also matches the share view, which carries its own layout.
      -->
      <div class="mx-auto w-full max-w-[1200px]">
        <slot />
      </div>
    </NLayout>
  </NLayout>
</template>
