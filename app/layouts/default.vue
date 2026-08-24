<script setup lang="ts">
import {
  NButton,
  NDrawer,
  NDrawerContent,
  NLayout,
  NLayoutHeader,
  NSpace,
  NText,
  NTooltip,
} from 'naive-ui'

const user = useSupabaseUser()
const supabase = useSupabaseClient()
const mode = useThemeMode()

// Matches the flat background baked into the logo PNGs, so the artwork sits on
// the header with no visible seam. #f5f5f5 is also naive-ui's light body colour.
const headerBg = computed(() => (mode.value === 'dark' ? '#131418' : '#f5f5f5'))

// The role is not in the session, so the admin entry point cannot be decided
// until the profile lands. Non-blocking: the header renders without it.
const { isAdmin, load: loadProfile } = useProfile()
onMounted(() => {
  void loadProfile()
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

/** Runs an action and closes the drawer, so no item has to remember to. */
function fromMenu(run: () => unknown) {
  return () => {
    menuOpen.value = false
    run()
  }
}

const menuItems = computed(() => [
  { label: 'Search', run: fromMenu(() => search.show()) },
  ...(isAdmin.value ? [{ label: 'Admin', run: fromMenu(() => navigateTo('/admin')) }] : []),
  { label: 'Trash', run: fromMenu(() => navigateTo('/trash')) },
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
    <NLayoutHeader
      bordered
      class="flex h-14 items-center px-5 max-[720px]:px-3"
      :style="{ backgroundColor: headerBg }"
    >
      <!--
        A plain flex row, not NSpace.
        NSpace wraps each child in an item of its own, so the hidden desktop
        cluster still took up a space-between slot and pushed the hamburger into
        the middle of the row instead of against the edge. A hidden child of a
        plain flex row collapses completely.
      -->
      <div class="flex w-full min-w-0 items-center justify-between gap-3">
        <NuxtLink to="/drive" aria-label="Go to your drive">
          <BrandLogo />
        </NuxtLink>
        <!--
          Five icon buttons and an email do not fit a phone header. Below 720px
          they move into a drawer behind one hamburger, which also gives each
          action room for a label instead of an icon to be guessed at.

          Both toggles sit on plain wrappers: `hidden` is a layered utility and
          `.n-button` / `.n-space` declare `display` unlayered, so hiding a
          naive-ui root with a utility does nothing at all — which is how the
          icons and the hamburger both ended up on screen at once (PLAN §8.4b).
        -->
        <div class="hidden max-[720px]:block">
          <NButton quaternary size="small" aria-label="Menu" @click="menuOpen = true">
            <svg viewBox="0 0 16 16" width="18" height="18" fill="currentColor" aria-hidden="true">
              <path d="M2 4h12v1.6H2zM2 7.2h12v1.6H2zM2 10.4h12V12H2z" />
            </svg>
          </NButton>
        </div>

        <div class="min-w-0 max-[720px]:hidden">
          <NSpace align="center" :wrap="false">
            <!-- Ahead of the actions: it identifies who you are signed in as,
                 which is context for them rather than another control. -->
            <span class="block max-w-[220px] truncate text-[13px] opacity-60">
              {{ user?.email }}
            </span>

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
      </div>
    </NLayoutHeader>
    <!--
      One list, so a new action cannot be added to the header and forgotten on
      mobile. `show` is bound rather than v-if so the drawer animates out.
    -->
    <NDrawer v-model:show="menuOpen" :width="220" placement="right">
      <NDrawerContent closable>
        <!--
          The email is not in the drawer's header at all.
          Whatever width it is given, a long address in that row competes with
          the close button — and an address with no spaces in it cannot be
          wrapped or shrunk below its longest word. A short fixed title always
          leaves the close button reachable; the address goes in the body, where
          it has the full width to truncate into.
        -->
        <template #header> Menu </template>

        <!--
          Plain buttons, right-aligned to match the drawer's edge. `justify-start`
          or `justify-end` on an NButton loses to its own unlayered
          `justify-content: center` (PLAN §8.4b), which is why every item sat
          centred no matter what was asked for.
        -->
        <p
          v-if="user?.email"
          class="border-line mb-2 overflow-hidden border-b pb-2 text-right text-xs text-ellipsis whitespace-nowrap opacity-60"
          :title="user.email"
        >
          {{ user.email }}
        </p>

        <nav class="flex flex-col items-stretch gap-0.5">
          <button
            v-for="item in menuItems"
            :key="item.label"
            type="button"
            class="drawer-item"
            :disabled="item.loading"
            @click="item.run()"
          >
            {{ item.loading ? 'Signing out…' : item.label }}
          </button>

          <div class="border-line mt-3 flex items-center justify-between border-t pt-3">
            <NText depth="3" class="text-xs">Appearance</NText>
            <ThemeToggle />
          </div>
        </nav>
      </NDrawerContent>
    </NDrawer>

    <SearchOverlay />

    <NLayout
      position="absolute"
      style="top: 56px"
      content-class="p-6 max-[760px]:px-3 max-[760px]:pt-3.5 max-[760px]:pb-8"
    >
      <slot />
    </NLayout>
  </NLayout>
</template>

<style scoped>
/*
 * A plain button, so the alignment actually applies. Text sits on the right,
 * against the edge the drawer slid in from.
 */
.drawer-item {
  padding: 9px 4px;
  font: inherit;
  font-size: 14px;
  color: inherit;
  text-align: right;
  background: none;
  border: 0;
  border-radius: 6px;
  cursor: pointer;
  transition: background-color 0.12s;
}
.drawer-item:hover:not(:disabled) {
  background: rgb(128 128 128 / 12%);
}
.drawer-item:disabled {
  opacity: 0.6;
  cursor: default;
}
.drawer-item:focus-visible {
  outline: 2px solid var(--color-brand);
  outline-offset: -2px;
}
</style>
