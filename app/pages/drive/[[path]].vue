<script setup lang="ts">
import { NCard, NEmpty, NText } from 'naive-ui'

useHead({ title: 'Drive' })
const user = useSupabaseUser()
</script>

<template>
  <NCard>
    <NEmpty description="Your drive is empty">
      <template #extra>
        <NText depth="3" style="font-size: 13px">
          Signed in as {{ user?.email }} — file browser lands in phase 3.
        </NText>
      </template>
    </NEmpty>
  </NCard>
</template>
