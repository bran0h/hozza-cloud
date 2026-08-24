<script setup lang="ts">
import { FOLDER_COLORS, FOLDER_COLOR_KEYS, type FolderColor } from '~~/shared/constants'

const value = defineModel<FolderColor | null>({ required: true })
</script>

<template>
  <!--
    A fixed palette, not a colour input: an arbitrary hex chosen in light mode is
    unreadable in dark mode as often as not, and a drive where every folder is a
    slightly different blue says nothing at all.
  -->
  <div class="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Folder colour">
    <button
      type="button"
      class="swatch none"
      role="radio"
      :aria-checked="value === null"
      :class="{ 'is-on': value === null }"
      title="No colour"
      aria-label="No colour"
      @click="value = null"
    >
      <span class="slash" aria-hidden="true" />
    </button>

    <button
      v-for="key in FOLDER_COLOR_KEYS"
      :key="key"
      type="button"
      class="swatch"
      role="radio"
      :aria-checked="value === key"
      :class="{ 'is-on': value === key }"
      :style="{ backgroundColor: FOLDER_COLORS[key] }"
      :title="key"
      :aria-label="key"
      @click="value = key"
    />
  </div>
</template>

<style scoped>
.swatch {
  width: 22px;
  height: 22px;
  padding: 0;
  background: none;
  border: 1px solid rgb(128 128 128 / 35%);
  border-radius: 999px;
  cursor: pointer;
  transition:
    transform 0.1s,
    box-shadow 0.1s;
}
.swatch:hover {
  transform: scale(1.12);
}
/* A ring rather than a tick: a tick inside 22px is unreadable at either theme. */
.swatch.is-on {
  box-shadow: 0 0 0 2px var(--color-brand);
}
.swatch:focus-visible {
  outline: 2px solid var(--color-brand);
  outline-offset: 2px;
}
.swatch.none {
  position: relative;
  overflow: hidden;
}
.slash {
  position: absolute;
  top: 50%;
  left: -2px;
  width: 26px;
  height: 1px;
  background: rgb(128 128 128 / 70%);
  transform: rotate(-45deg);
}
</style>
