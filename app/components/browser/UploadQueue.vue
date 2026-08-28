<script setup lang="ts">
import { NButton, NCard, NProgress, NText } from 'naive-ui'

const { items, problems, retryable, cancel, retry, retryAll, clearFinished } = useUploader()

/**
 * A folder upload can be hundreds of files. Rendering all of them turns the
 * queue into a full-height wall that covers the drive behind it, so only a few
 * are shown and the rest are summarised.
 */
const MAX_VISIBLE = 4

const visible = computed(() => items.value.length > 0 || problems.value.length > 0)

const showReport = ref(false)

const pendingItems = computed(() =>
  items.value.filter((i) => i.state !== 'done' && i.state !== 'error' && i.state !== 'cancelled'),
)
const remaining = computed(() => pendingItems.value.length)

/** In-flight first — a finished upload is not what anyone is watching. */
const shown = computed(() => {
  const active = pendingItems.value
  if (active.length >= MAX_VISIBLE) return active.slice(0, MAX_VISIBLE)
  const rest = items.value.filter((i) => !active.includes(i))
  return [...active, ...rest].slice(0, MAX_VISIBLE)
})

const hidden = computed(() => items.value.length - shown.value.length)

const failed = computed(() => items.value.filter((i) => i.state === 'error').length)

/*
 * Progress across the batch, not a count of what is left.
 *
 * "Uploading 12 files" said nothing about how far along it was — with fifty
 * files the only way to tell was to watch the list scroll past. Cancelled items
 * leave both halves, or the total keeps counting things nobody is waiting for.
 */
const counted = computed(() => items.value.filter((i) => i.state !== 'cancelled'))
const finished = computed(
  () => counted.value.filter((i) => i.state === 'done' || i.state === 'error').length,
)

const title = computed(() => {
  const total = counted.value.length
  // With no queue at all, any problems are ones restored from an earlier visit
  // — "Nothing uploaded" would be a lie about an upload that never started.
  if (!total) return problems.value.length ? 'Unfinished uploads' : 'Uploads'
  if (remaining.value > 0) return `Uploading ${finished.value} of ${total}`
  return failed.value ? `${finished.value - failed.value} of ${total} uploaded` : 'Uploads finished'
})

const LABEL: Record<string, string> = {
  queued: 'Waiting',
  thumbnailing: 'Preparing',
  uploading: 'Uploading',
  finalising: 'Finishing',
  done: 'Done',
  error: 'Failed',
  cancelled: 'Cancelled',
}
</script>

<template>
  <Transition name="slide">
    <!--
      The positioning lives on a plain wrapper, not on the card.

      naive-ui injects `.n-card { position: relative; width: 100% }` at runtime
      as unlayered CSS, and unlayered rules beat every `@layer utilities` rule
      no matter how specific — so `fixed right-5 bottom-5 w-[330px]` on the card
      itself did nothing at all, and the queue sat in normal flow at full width.
      It only looked right before the Tailwind conversion because scoped CSS is
      unlayered too.
    -->
    <div
      v-if="visible"
      class="fixed right-5 bottom-5 z-500 max-h-[50vh] w-[330px] overflow-auto max-[620px]:inset-x-2.5 max-[620px]:max-h-[42vh] max-[620px]:w-auto"
    >
      <NCard size="small" :bordered="true">
        <template #header>
          <span class="text-[13px]">{{ title }}</span>
        </template>
        <template #header-extra>
          <NButton text size="tiny" @click="clearFinished"> Clear </NButton>
        </template>

        <ul class="m-0 flex list-none flex-col gap-3 p-0">
          <li v-for="item in shown" :key="item.id" class="flex flex-col gap-1">
            <div class="flex items-center justify-between gap-2">
              <span
                class="overflow-hidden text-xs whitespace-nowrap text-ellipsis"
                :title="item.file.name"
                >{{ item.file.name }}</span
              >
              <NButton
                v-if="['queued', 'thumbnailing', 'uploading'].includes(item.state)"
                text
                size="tiny"
                @click="cancel(item.id)"
              >
                Cancel
              </NButton>
              <!--
                Only where it can work: a 403 or an oversized file fails the same
                way every time, and `errorRetryable` is how the queue knows.
              -->
              <NButton
                v-else-if="item.state === 'error' && item.errorRetryable !== false"
                text
                size="tiny"
                type="primary"
                @click="retry(item.id)"
              >
                Retry
              </NButton>
            </div>
            <NProgress
              :percentage="item.progress"
              :status="
                item.state === 'error' ? 'error' : item.state === 'done' ? 'success' : 'default'
              "
              :height="4"
              :show-indicator="false"
            />
            <NText
              :type="item.state === 'error' ? 'error' : 'default'"
              depth="3"
              class="text-[11px]"
            >
              {{ item.error || LABEL[item.state] }}
            </NText>
          </li>
        </ul>

        <NText v-if="hidden > 0" depth="3" class="mt-2.5 block text-xs"> {{ hidden }} more </NText>

        <!--
          The count alone was a dead end: a folder upload skips files for half a
          dozen different reasons and none of them were written down anywhere.
        -->
        <NButton
          v-if="problems.length"
          text
          size="tiny"
          type="warning"
          class="mt-2.5"
          @click="showReport = true"
        >
          {{ problems.length }} item{{ problems.length === 1 ? '' : 's' }} not uploaded — why?
        </NButton>

        <!--
          The report is where the reasons and the per-reason retries live; this
          is the shortcut for the common case where every failure has the same
          cause and the answer is simply "try again".
        -->
        <NButton
          v-if="retryable.length > 1"
          text
          size="tiny"
          type="primary"
          class="mt-1 block"
          @click="retryAll"
        >
          Retry {{ retryable.length }} failed
        </NButton>
      </NCard>
    </div>
  </Transition>

  <!--
    Mounted only while it is open: naive-ui's `useMessage` needs a provider
    above it, and a modal that is almost never shown should not insist on one
    for every page that renders the queue.
  -->
  <BrowserUploadReportModal v-if="showReport" v-model:show="showReport" :problems="problems" />
</template>

<style scoped>
/* Vue transition hooks cannot be expressed as utilities. */
.slide-enter-active,
.slide-leave-active {
  transition:
    transform 0.25s ease,
    opacity 0.25s ease;
}
.slide-enter-from,
.slide-leave-to {
  transform: translateY(12px);
  opacity: 0;
}
</style>
