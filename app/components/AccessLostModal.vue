<script setup lang="ts">
import { NButton, NModal, NResult } from 'naive-ui'

const props = withDefaults(
  defineProps<{
    show: boolean
    /** Where the button sends them. A full load, so nothing stale survives. */
    to?: string
    actionLabel?: string
    title?: string
    description?: string
  }>(),
  {
    to: '/drive',
    actionLabel: 'Go to my drive',
    title: 'You no longer have access',
    description:
      'This folder is not shared with you any more. Anything still on screen is out of date.',
  },
)

function leave() {
  // Not navigateTo: the listing, the icon map and the upload queue all belong to
  // a folder that is gone, and a reload is the one thing certain to drop them.
  window.location.href = props.to
}
</script>

<template>
  <!--
    Deliberately not closable. There is no useful state behind it — every action
    on the page would now fail — so dismissing it would only hand back a listing
    that lies.
  -->
  <NModal
    :show="show"
    :mask-closable="false"
    :closable="false"
    :close-on-esc="false"
    preset="card"
    style="max-width: 420px"
  >
    <NResult status="403" :title="title" :description="description">
      <template #footer>
        <NButton type="primary" @click="leave">
          {{ actionLabel }}
        </NButton>
      </template>
    </NResult>
  </NModal>
</template>
