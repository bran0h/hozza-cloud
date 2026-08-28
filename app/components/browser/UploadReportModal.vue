<script setup lang="ts">
import { NButton, NModal, NTag, NText, useMessage } from 'naive-ui'
import type { UploadProblem } from '~/composables/useUploader'
import { formatDateTime } from '~/utils/format'

/**
 * Why an upload came out smaller than the folder.
 *
 * Every discarded item used to vanish in silence — junk filters, files the
 * browser could not read, folders that could not be created, uploads that
 * failed — and the only symptom was a file count that did not match Finder.
 * This is the list, with a copy button, because the useful next step is usually
 * to paste it somewhere.
 *
 * It is also where a failed upload gets a second chance: anything still open in
 * this tab can be sent again from here, and a timeout on the final handshake
 * resends the handshake rather than the whole file.
 */
const props = defineProps<{ problems: UploadProblem[] }>()
const show = defineModel<boolean>('show', { required: true })

const message = useMessage()
const { retry, clearProblems } = useUploader()

const STAGE_LABEL: Record<string, string> = {
  collect: 'Skipped',
  folder: 'No folder',
  upload: 'Failed',
}

interface Group {
  reason: string
  stage: string
  /** The raw error text, identical for everything in the group. */
  detail?: string
  names: string[]
  /** Queue entries that can be sent again right now. */
  itemIds: string[]
  /** True when another attempt could work, even if not from this page load. */
  retryable: boolean
  /** Oldest timestamp in the group; only restored entries carry one. */
  at?: number
}

/** Same reason, many files — the shape a folder upload actually produces. */
const grouped = computed<Group[]>(() => {
  const by = new Map<string, Group>()
  for (const p of props.problems) {
    const key = `${p.stage} ${p.reason}`
    const entry = by.get(key) ?? {
      reason: p.reason,
      stage: p.stage,
      detail: p.detail,
      names: [],
      itemIds: [],
      retryable: false,
      at: p.at,
    }
    entry.names.push(p.name)
    if (p.itemId) entry.itemIds.push(p.itemId)
    if (p.retryable) entry.retryable = true
    if (p.at && (!entry.at || p.at < entry.at)) entry.at = p.at
    by.set(key, entry)
  }
  // Biggest group first: with a hundred problems, the one that explains
  // ninety of them is the one worth reading.
  return [...by.values()].sort((a, b) => b.names.length - a.names.length)
})

const retryableCount = computed(() => grouped.value.reduce((n, g) => n + g.itemIds.length, 0))

/** Files that could go up again, but only after the user picks them again. */
const needsReselect = computed(() => grouped.value.some((g) => g.retryable && !g.itemIds.length))

const asText = computed(() =>
  grouped.value
    .map(
      (g) =>
        `${STAGE_LABEL[g.stage] ?? g.stage} — ${g.reason} (${g.names.length})` +
        (g.detail ? `\n  [${g.detail}]` : '') +
        '\n' +
        g.names.map((n) => `  ${n}`).join('\n'),
    )
    .join('\n\n'),
)

function retryGroup(group: Group) {
  for (const id of group.itemIds) retry(id)
  message.info(`Retrying ${group.itemIds.length} file${group.itemIds.length === 1 ? '' : 's'}`)
  // The queue itself shows the progress, so there is nothing left to read here.
  show.value = false
}

function retryEverything() {
  for (const group of grouped.value) for (const id of group.itemIds) retry(id)
  message.info(`Retrying ${retryableCount.value} file${retryableCount.value === 1 ? '' : 's'}`)
  show.value = false
}

function dismiss() {
  clearProblems()
  show.value = false
}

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
        <template v-if="needsReselect">
          Anything from an earlier visit has to be added again — the browser does not let a page
          reopen files you picked before the last reload.
        </template>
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

          <!--
            Retry sits with the reason, not with each file: a folder upload that
            times out produces one reason and eighty rows, and eighty buttons is
            not a UI.
          -->
          <NButton
            v-if="group.itemIds.length"
            size="tiny"
            type="primary"
            class="ml-auto"
            @click="retryGroup(group)"
          >
            Retry {{ group.itemIds.length }}
          </NButton>
          <NText v-else-if="group.retryable" depth="3" class="ml-auto text-[11px]">
            Add {{ group.names.length === 1 ? 'the file' : 'these files' }} again to retry
          </NText>
        </div>

        <!--
          The original error text, kept because "the server took too long" is
          the right thing to read first and `[POST] "/api/…": 504` is the right
          thing to paste into a bug report.
        -->
        <NText v-if="group.detail" depth="3" class="font-mono text-[10px] break-all opacity-60">
          {{ group.detail }}
        </NText>
        <NText v-if="group.at" depth="3" class="text-[10px]">
          from {{ formatDateTime(new Date(group.at).toISOString()) }}
        </NText>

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
        <!--
          Dismiss, not Close: this list outlives the page load, so there has to
          be one button that means "I have dealt with these".
        -->
        <NButton size="small" @click="dismiss">Dismiss all</NButton>
        <NButton v-if="retryableCount" size="small" type="primary" @click="retryEverything">
          Retry {{ retryableCount }}
        </NButton>
        <NButton v-else size="small" type="primary" @click="show = false">Close</NButton>
      </div>
    </template>
  </NModal>
</template>
