<script setup lang="ts">
import { NAlert, NButton, NInput, NSelect, NText, NUpload, useMessage } from 'naive-ui'
import type { UploadCustomRequestOptions } from 'naive-ui'

definePageMeta({ middleware: 'admin' })
useHead({ title: 'File icons · Admin' })

const message = useMessage()

interface Rule {
  id: string
  match_type: 'extension' | 'mime' | 'mime_prefix'
  match_value: string
  icon_key: string
  label: string | null
}

const { data, pending, refresh } = await useFetch<{ rules: Rule[] }>('/api/admin/icons', {
  lazy: true,
  server: false,
})

const form = reactive({
  matchType: 'extension' as Rule['match_type'],
  matchValue: '',
  iconKey: '',
  label: '',
})

const busy = ref(false)
/** What the last upload stripped, kept visible until the rule is saved. */
const stripped = ref<string[]>([])

async function upload({ file, onFinish, onError }: UploadCustomRequestOptions) {
  const body = new FormData()
  body.append('file', file.file as File)
  try {
    const res = await $fetch<{ url: string; removed: string[] }>('/api/admin/icons/upload', {
      method: 'POST',
      body,
    })
    form.iconKey = res.url
    stripped.value = res.removed
    message.success(
      res.removed.length ? 'Uploaded — some content was removed' : 'Uploaded and cleaned',
    )
    onFinish()
  } catch (e: any) {
    message.error(e?.data?.message ?? 'Could not upload that SVG')
    onError()
  }
}

async function saveRule() {
  if (!form.matchValue.trim() || !form.iconKey.trim()) {
    message.error('A match and an icon are both needed')
    return
  }
  busy.value = true
  try {
    await $fetch('/api/admin/icons', {
      method: 'POST',
      body: {
        matchType: form.matchType,
        matchValue: form.matchValue.trim(),
        iconKey: form.iconKey.trim(),
        label: form.label.trim() || undefined,
      },
    })
    form.matchValue = ''
    form.label = ''
    stripped.value = []
    await refresh()
    message.success('Rule saved')
  } catch (e: any) {
    message.error(e?.data?.message ?? 'Could not save the rule')
  } finally {
    busy.value = false
  }
}

async function remove(rule: Rule) {
  busy.value = true
  try {
    await $fetch(`/api/admin/icons/${rule.id}`, { method: 'DELETE' })
    await refresh()
  } catch (e: any) {
    message.error(e?.data?.message ?? 'Could not delete')
  } finally {
    busy.value = false
  }
}

const TYPE_LABEL = {
  extension: 'Extension',
  mime: 'MIME type',
  mime_prefix: 'MIME prefix',
} as const

const PLACEHOLDER = {
  extension: 'psd',
  mime: 'image/vnd.adobe.photoshop',
  mime_prefix: 'image',
} as const
</script>

<template>
  <div>
    <AdminNav />

    <section class="mb-7 max-w-[680px]">
      <h2 class="mt-0 mb-1 text-sm font-semibold">Add or replace a rule</h2>
      <NText depth="3" class="mb-3 block text-xs">
        Most specific wins: an extension beats an exact MIME type, which beats a MIME prefix.
      </NText>

      <div class="flex flex-wrap items-start gap-2">
        <NSelect
          v-model:value="form.matchType"
          size="small"
          class="w-[150px]"
          :options="Object.entries(TYPE_LABEL).map(([value, label]) => ({ label, value }))"
        />
        <NInput
          v-model:value="form.matchValue"
          size="small"
          class="w-[220px]"
          :placeholder="PLACEHOLDER[form.matchType]"
        />
        <NInput
          v-model:value="form.iconKey"
          size="small"
          class="w-[260px]"
          placeholder="/icons/filetypes/generic.svg"
        />
        <NUpload :custom-request="upload" :show-file-list="false" accept=".svg,image/svg+xml">
          <NButton size="small" secondary> Upload SVG </NButton>
        </NUpload>
        <NButton size="small" type="primary" :loading="busy" @click="saveRule"> Save rule </NButton>
      </div>

      <NAlert v-if="stripped.length" type="warning" :bordered="false" class="mt-3">
        Stored, with this removed: {{ stripped.join(', ') }}.
      </NAlert>

      <div v-if="form.iconKey" class="mt-3 flex items-center gap-2">
        <img :src="form.iconKey" alt="" class="size-8" />
        <NText depth="3" class="text-xs">{{ form.iconKey }}</NText>
      </div>
    </section>

    <div v-if="pending && !data" class="shimmer h-40 rounded-lg" />

    <div v-else class="overflow-x-auto">
      <table class="w-full min-w-[560px] border-collapse text-left text-[13px]">
        <thead>
          <tr class="border-b border-black/10 dark:border-white/10">
            <th class="py-2 pr-3 font-medium whitespace-nowrap">Icon</th>
            <th class="py-2 pr-3 font-medium whitespace-nowrap">Match</th>
            <th class="py-2 pr-3 font-medium whitespace-nowrap">Value</th>
            <th class="py-2 pr-3 font-medium whitespace-nowrap">File</th>
            <th class="py-2 whitespace-nowrap" />
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="rule in data?.rules ?? []"
            :key="rule.id"
            class="border-b border-black/5 dark:border-white/5"
          >
            <td class="py-2 pr-3 whitespace-nowrap">
              <img :src="rule.icon_key" alt="" class="size-6" />
            </td>
            <td class="py-2 pr-3 whitespace-nowrap">{{ TYPE_LABEL[rule.match_type] }}</td>
            <td class="py-2 pr-3 font-mono text-xs whitespace-nowrap">{{ rule.match_value }}</td>
            <td class="max-w-[280px] truncate py-2 pr-3 text-xs opacity-70 whitespace-nowrap">
              {{ rule.icon_key }}
            </td>
            <td class="py-2 text-right whitespace-nowrap">
              <NButton text size="tiny" :disabled="busy" @click="remove(rule)"> Remove </NButton>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
