<script setup lang="ts">
import { NCheckbox, NDatePicker, NInput, NRadio, NRadioGroup, NSpace, NText } from 'naive-ui'
import { MIN_SHARE_PASSWORD, type ShareOptions, validateShareOptions } from '~/utils/shareOptions'

withDefaults(
  defineProps<{
    /** Shown when a password is already set and blank means "keep it". */
    passwordPlaceholder?: string
  }>(),
  { passwordPlaceholder: 'Choose a password' },
)

const options = defineModel<ShareOptions>({ required: true })

const passwordError = computed(() => validateShareOptions(options.value))
</script>

<template>
  <NSpace vertical size="large">
    <div>
      <NText depth="3" class="lbl"> People with the link can </NText>
      <NRadioGroup v-model:value="options.permission">
        <NSpace vertical size="small">
          <NRadio value="read"> View and download </NRadio>
          <NRadio value="upload"> View, download and upload </NRadio>
        </NSpace>
      </NRadioGroup>
    </div>

    <div>
      <NCheckbox v-model:checked="options.useExpiry"> Set an expiry date </NCheckbox>
      <NDatePicker
        v-if="options.useExpiry"
        v-model:value="options.expiresAt"
        type="datetime"
        clearable
        style="margin-top: 8px; width: 100%"
      />
    </div>

    <div>
      <NCheckbox v-model:checked="options.usePassword"> Require a password </NCheckbox>
      <NInput
        v-if="options.usePassword"
        v-model:value="options.password"
        type="password"
        show-password-on="click"
        :placeholder="passwordPlaceholder"
        :status="passwordError ? 'error' : undefined"
        style="margin-top: 8px"
      />
      <NText
        v-if="options.usePassword"
        :type="passwordError ? 'error' : 'default'"
        depth="3"
        class="hint"
      >
        {{ passwordError ?? `At least ${MIN_SHARE_PASSWORD} characters.` }}
      </NText>
    </div>
  </NSpace>
</template>

<style scoped>
.lbl {
  display: block;
  font-size: 12px;
  margin-bottom: 8px;
}
.hint {
  display: block;
  font-size: 12px;
  margin-top: 6px;
}
</style>
