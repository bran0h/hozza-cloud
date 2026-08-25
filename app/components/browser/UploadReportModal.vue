<script setup lang="ts">
import { NButton, NModal, NTag, NText, useMessage } from 'naive-ui'

/**
 * Why an upload came out smaller than the folder.
 *
 * Every discarded item used to vanish in silence — junk filters, files the
 * browser could not read, folders that could not be created, uploads that
 * failed — and the only symptom was a file count that did not match Finder.
 * This is the list, with a copy button, because the useful next step is usually
 * to paste it somewhere.
 */
const props = defineProps<{ problems: Array<{ name: string; reason: string; stage: string }> }>()
const show = defineModel<boolean>('show', { required: true })

const message = useMessage()

const STAGE_LABEL: Record<string, string> = {
  collect: 'Skipped',
  folder: 'No folder',
  upload: 'Failed',
}

/** Same reason, many files — the shape a folder upload actually produces. */
const grouped = computed(() => {
  const by = new Map<string, { reason: string; stage: string; names: string[] }>()
  for (const p of props.problems) {
    const key = `${p.stage} ${p.reason}`
    const entry = by.get(key) ?? { reason: p.reason, stage: p.stage, names: [] }
    entry.names.push(p.name)
    by.set(key, entry)
  }
  // Biggest group first: with a hundred problems, the one that explains
  // ninety of them is the one worth reading.
  return [...by.values()].sort((a, b) => b.names.length - a.names.length)
})

const asText = computed(() =>
  grouped.value
    .map(
      (g) =>
        `${STAGE_LABEL[g.stage] ?? g.stage} — ${g.reason} (${g.names.length})\n` +
        g.names.map((n) => `  ${n}`).join('\n'),
    )
    .join('\n\n'),
)

async function copy() {
  try {
    await navigator.clipboard.writeText(asText.value)
    message.success('Report copied')
  } catch {
    message.error('Could not copy to the clipboard')
  }
}
</script>

<template>
  <NModal
    v-model:show="show"
    preset="card"
    title="Upload report"
    class="max-w-[640px]"
    :bordered="false"
  >
    <div class="flex flex-col gap-4">
      <NText depth="3" class="text-xs">
        {{ problems.length }} item{{ problems.length === 1 ? '' : 's' }} did not make it into your
        drive.
      </NText>

      <div
        v-for="(group, i) in grouped"
        :key="i"
        class="flex flex-col gap-1.5 border-t border-(--n-border-color) pt-3 first:border-t-0 first:pt-0"
      >
        <div class="flex items-center gap-2">
          <NTag
            size="tiny"
            :type="group.stage === 'collect' ? 'warning' : 'error'"
            :bordered="false"
          >
            {{ STAGE_LABEL[group.stage] ?? group.stage }}
          </NTag>
          <span class="text-[13px]">{{ group.reason }}</span>
          <NText depth="3" class="text-xs">· {{ group.names.length }}</NText>
        </div>
        <ul class="m-0 max-h-40 list-none overflow-auto p-0">
          <li
            v-for="name in group.names"
            :key="name"
            class="overflow-hidden font-mono text-[11px] text-ellipsis whitespace-nowrap opacity-70"
            :title="name"
          >
            {{ name }}
          </li>
        </ul>
      </div>
    </div>

    <template #footer>
      <div class="flex justify-end gap-2">
        <NButton size="small" @click="copy">Copy</NButton>
        <NButton size="small" type="primary" @click="show = false">Close</NButton>
      </div>
    </template>
  </NModal>
</template>
