<script setup lang="ts">
import { NButton } from 'naive-ui'

const emit = defineEmits<{ open: [] }>()
</script>

<template>
  <!--
    On a plain wrapper, not the button: `hidden` is a layered utility and
    `.n-button` declares `display: inline-flex` unlayered, so hiding a naive-ui
    root with a utility does nothing at all (PLAN §8.4b).
  -->
  <div class="hidden max-[720px]:block">
    <NButton quaternary size="small" aria-label="Menu" @click="emit('open')">
      <svg viewBox="0 0 16 16" width="18" height="18" fill="currentColor" aria-hidden="true">
        <path d="M2 4h12v1.6H2zM2 7.2h12v1.6H2zM2 10.4h12V12H2z" />
      </svg>
    </NButton>
  </div>
</template>
