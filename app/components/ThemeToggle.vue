<script setup lang="ts">
import { NButton, NTooltip } from 'naive-ui'

const mode = useThemeMode()
const isDark = computed(() => mode.value === 'dark')

function toggle() {
  mode.value = isDark.value ? 'light' : 'dark'
}
</script>

<template>
  <NTooltip
    trigger="hover"
    :delay="400"
  >
    <template #trigger>
      <NButton
        quaternary
        circle
        size="small"
        :aria-label="isDark ? 'Switch to light mode' : 'Switch to dark mode'"
        @click="toggle"
      >
        <span
          class="icon"
          :class="{ 'is-dark': isDark }"
        >
          <!-- sun -->
          <svg
            class="sun"
            viewBox="0 0 24 24"
            width="17"
            height="17"
            fill="none"
            aria-hidden="true"
          >
            <circle
              cx="12"
              cy="12"
              r="4.2"
              fill="currentColor"
            />
            <g
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
            >
              <path d="M12 2.6v2.2M12 19.2v2.2M2.6 12h2.2M19.2 12h2.2" />
              <path d="M5.4 5.4l1.6 1.6M17 17l1.6 1.6M18.6 5.4L17 7M7 17l-1.6 1.6" />
            </g>
          </svg>
          <!-- moon -->
          <svg
            class="moon"
            viewBox="0 0 24 24"
            width="17"
            height="17"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M20.3 14.2A8.5 8.5 0 0 1 9.8 3.7a8.5 8.5 0 1 0 10.5 10.5z"
              fill="currentColor"
            />
          </svg>
        </span>
      </NButton>
    </template>
    {{ isDark ? 'Light mode' : 'Dark mode' }}
  </NTooltip>
</template>

<style scoped>
/*
  Both glyphs are stacked and cross-faded. Swapping the SVG outright would pop;
  rotating the outgoing icon out and the incoming one in reads as one control
  changing state.
*/
.icon {
  position: relative;
  display: block;
  width: 17px;
  height: 17px;
}
.icon svg {
  position: absolute;
  inset: 0;
  transition: opacity 220ms ease, transform 320ms cubic-bezier(.34, 1.4, .64, 1);
}
.sun  { opacity: 1; transform: rotate(0deg) scale(1); }
.moon { opacity: 0; transform: rotate(-70deg) scale(.5); }
.is-dark .sun  { opacity: 0; transform: rotate(70deg) scale(.5); }
.is-dark .moon { opacity: 1; transform: rotate(0deg) scale(1); }

@media (prefers-reduced-motion: reduce) {
  .icon svg { transition: opacity 120ms linear; transform: none !important; }
}
</style>
