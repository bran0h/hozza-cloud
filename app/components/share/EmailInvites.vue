<script setup lang="ts">
import { NButton, NInput, NInputGroup, NTag, NText } from 'naive-ui'

const emails = defineModel<string[]>({ required: true })

withDefaults(defineProps<{ placeholder?: string }>(), {
  placeholder: 'name@example.com',
})

const draft = ref('')
const error = ref<string | null>(null)

// Deliberately permissive. Strict RFC validation rejects addresses that work,
// and the real check is whether they can sign in with it — this only catches
// obvious typos before they become a silent no-op invitation.
const LOOKS_LIKE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function add() {
  const raw = draft.value.trim()
  if (!raw) return

  // Accept a pasted list: "a@x.com, b@y.com c@z.com" adds three.
  const candidates = raw.split(/[,;\s]+/).map(s => s.trim()).filter(Boolean)
  const invalid = candidates.filter(c => !LOOKS_LIKE_EMAIL.test(c))

  if (invalid.length) {
    error.value = invalid.length === 1
      ? `“${invalid[0]}” does not look like an email address`
      : `${invalid.length} of those do not look like email addresses`
    return
  }

  const existing = new Set(emails.value.map(e => e.toLowerCase()))
  const added = candidates.filter(c => !existing.has(c.toLowerCase()))

  emails.value = [...emails.value, ...added]
  draft.value = ''
  error.value = null
}

function remove(email: string) {
  emails.value = emails.value.filter(e => e !== email)
}

/**
 * Committing the draft is the caller's job at submit time, not something that
 * happens because focus moved — clicking elsewhere should never add a
 * half-typed address. The parent calls this before building its payload so a
 * typed-but-not-entered address is still not silently lost.
 *
 * Returns false when the draft is present but invalid, so the caller can stop
 * rather than submit while an error is on screen.
 */
function flush(): boolean {
  if (!draft.value.trim()) return true
  add()
  return !error.value
}

defineExpose({ flush })
</script>

<template>
  <div>
    <NInputGroup>
      <NInput
        v-model:value="draft"
        :placeholder="placeholder"
        :status="error ? 'error' : undefined"
        @keydown.enter.prevent="add"
        @input="error = null"
      />
      <NButton
        :disabled="!draft.trim()"
        @click="add"
      >
        Add
      </NButton>
    </NInputGroup>

    <NText
      v-if="error"
      type="error"
      class="hint"
    >
      {{ error }}
    </NText>
    <NText
      v-else
      depth="3"
      class="hint"
    >
      Press Enter to add. They sign in with Google using that address.
    </NText>

    <div
      v-if="emails.length"
      class="tags"
    >
      <NTag
        v-for="email in emails"
        :key="email"
        closable
        size="small"
        round
        @close="remove(email)"
      >
        {{ email }}
      </NTag>
    </div>
  </div>
</template>

<style scoped>
.hint { display: block; font-size: 12px; margin-top: 6px; }
.tags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
</style>
