<script setup lang="ts">
import { NButton, NCard, NProgress, NText } from 'naive-ui'

const { items, cancel, clearFinished } = useUploader()

/**
 * A folder upload can be hundreds of files. Rendering all of them turns the
 * queue into a full-height wall that covers the drive behind it, so only a few
 * are shown and the rest are summarised.
 */
const MAX_VISIBLE = 4

const visible = computed(() => items.value.length > 0)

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
          <span style="font-size: 13px">
            {{
              remaining > 0 ? `Uploading ${remaining} file${remaining === 1 ? '' : 's'}` : 'Uploads'
            }}
          </span>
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

        <NText v-if="hidden > 0" depth="3" class="mt-2.5 block text-xs">
          {{ hidden }} more{{ failed ? ` · ${failed} failed` : '' }}
        </NText>
      </NCard>
    </div>
  </Transition>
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
