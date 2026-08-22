<script setup lang="ts">
import { NButton, NCard, NProgress, NText } from 'naive-ui'

const { items, cancel, clearFinished } = useUploader()

const visible = computed(() => items.value.length > 0)
const remaining = computed(() => items.value.filter(i =>
  i.state !== 'done' && i.state !== 'error' && i.state !== 'cancelled').length)

const LABEL: Record<string, string> = {
  queued: 'Waiting', thumbnailing: 'Preparing', uploading: 'Uploading',
  finalising: 'Finishing', done: 'Done', error: 'Failed', cancelled: 'Cancelled',
}
</script>

<template>
  <Transition name="slide">
    <NCard
      v-if="visible"
      class="queue"
      size="small"
      :bordered="true"
    >
      <template #header>
        <span style="font-size: 13px">
          {{ remaining > 0 ? `Uploading ${remaining} file${remaining === 1 ? '' : 's'}` : 'Uploads' }}
        </span>
      </template>
      <template #header-extra>
        <NButton
          text
          size="tiny"
          @click="clearFinished"
        >
          Clear
        </NButton>
      </template>

      <ul class="list">
        <li
          v-for="item in items"
          :key="item.id"
          class="row"
        >
          <div class="top">
            <span
              class="fname"
              :title="item.file.name"
            >{{ item.file.name }}</span>
            <NButton
              v-if="['queued', 'thumbnailing', 'uploading'].includes(item.state)"
              text
              size="tiny"
              @click="cancel(item.id)"
            >
              Cancel
            </NButton>
          </div>
          <NProgress
            :percentage="item.progress"
            :status="item.state === 'error' ? 'error' : item.state === 'done' ? 'success' : 'default'"
            :height="4"
            :show-indicator="false"
          />
          <NText
            :type="item.state === 'error' ? 'error' : 'default'"
            depth="3"
            class="state"
          >
            {{ item.error || LABEL[item.state] }}
          </NText>
        </li>
      </ul>
    </NCard>
  </Transition>
</template>

<style scoped>
.queue { position: fixed; right: 20px; bottom: 20px; width: 330px; z-index: 500; max-height: 60vh; overflow: auto; }
.list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 12px; }
.row { display: flex; flex-direction: column; gap: 4px; }
.top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.fname { font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.state { font-size: 11px; }
.slide-enter-active, .slide-leave-active { transition: transform .25s ease, opacity .25s ease; }
.slide-enter-from, .slide-leave-to { transform: translateY(12px); opacity: 0; }
</style>
