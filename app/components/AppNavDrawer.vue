<script setup lang="ts">
import { NDrawer, NDrawerContent, NText } from 'naive-ui'

export interface NavItem {
  label: string
  run: () => unknown
  loading?: boolean
}

const props = defineProps<{ items: NavItem[]; email?: string | null }>()
const show = defineModel<boolean>('show', { required: true })

/** Runs an action and closes the drawer, so no item has to remember to. */
function pick(item: NavItem) {
  // Signing out reloads the page, so leaving it open costs nothing and closing
  // it first would flash an empty drawer.
  if (!item.loading) show.value = false
  item.run()
}

void props
</script>

<template>
  <!--
    One drawer for the app and the share view: five icon buttons and an email do
    not fit a phone header, and neither layout should be inventing its own
    version of the same list.

    `show` is bound rather than v-if so it animates out.
  -->
  <NDrawer v-model:show="show" :width="260" placement="right">
    <NDrawerContent closable>
      <!--
        The email is not in the header. Whatever width it is given, an address
        has no spaces to break at, so in that row it competes with the close
        button and pushes it off screen.
      -->
      <template #header> Menu </template>

      <p
        v-if="email"
        class="border-line mb-2 overflow-hidden border-b pb-2 text-right text-xs text-ellipsis whitespace-nowrap opacity-60"
        :title="email"
      >
        {{ email }}
      </p>

      <nav class="flex flex-col items-stretch gap-0.5">
        <button
          v-for="item in items"
          :key="item.label"
          type="button"
          class="drawer-item"
          :disabled="item.loading"
          @click="pick(item)"
        >
          {{ item.label }}
        </button>

        <!-- The header meter is desktop-only, so on a phone this is the only
             place usage is visible at all. -->
        <div class="border-line mt-3 border-t pt-3">
          <NText depth="3" class="mb-1.5 block text-xs">Storage</NText>
          <StorageMeter compact />
        </div>

        <div class="border-line mt-3 flex items-center justify-between border-t pt-3">
          <NText depth="3" class="text-xs">Appearance</NText>
          <ThemeToggle />
        </div>
      </nav>
    </NDrawerContent>
  </NDrawer>
</template>

<style scoped>
/*
 * A plain button, so the alignment actually applies: `justify-start` on an
 * NButton loses to its own `justify-content: center` (PLAN §8.4b). Text sits on
 * the right, against the edge the drawer slid in from.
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
