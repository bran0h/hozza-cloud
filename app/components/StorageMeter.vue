<script setup lang="ts">
import { NProgress, NText, NTooltip } from 'naive-ui'
import { formatBytes } from '~/utils/format'

withDefaults(defineProps<{ compact?: boolean }>(), { compact: false })

const { profile } = useProfile()

/*
 * Nothing was ever shown: /api/me has reported quota and usage from the start
 * and no screen consumed it, so the first anyone knew about being full was an
 * upload failing with "You are out of space".
 */
const quota = computed(() => Number(profile.value?.quotaBytes ?? 0))
const used = computed(() => Number(profile.value?.usedBytes ?? 0))

// A quota of 0 means "no uploads at all" rather than "unlimited", and dividing
// by it would report NaN%.
const percent = computed(() =>
  quota.value > 0 ? Math.min(100, (used.value / quota.value) * 100) : 0,
)

const status = computed(() => {
  if (percent.value >= 95) return 'error'
  if (percent.value >= 80) return 'warning'
  return 'default'
})

const label = computed(() => `${formatBytes(used.value)} of ${formatBytes(quota.value)}`)

/** Hidden entirely for an account with no drive of its own — nothing to fill. */
const visible = computed(() => Boolean(profile.value && quota.value > 0))
</script>

<template>
  <div v-if="visible" :class="compact ? 'w-full' : 'w-[150px]'">
    <NTooltip :delay="300" :disabled="compact">
      <template #trigger>
        <div>
          <NProgress
            :percentage="percent"
            :status="status"
            :height="compact ? 6 : 4"
            :show-indicator="false"
            :border-radius="3"
          />
          <NText v-if="compact" depth="3" class="mt-1 block text-[11px]">
            {{ label }}
          </NText>
        </div>
      </template>
      {{ label }} used
    </NTooltip>
  </div>
</template>
