<script setup lang="ts">
import { t } from '../../i18n'
import { Ghost } from 'lucide-vue-next'
import logo from '../../assets/logo.png'

defineProps<{ incognito?: boolean }>()

// Saludo según la hora local. Sin nombre de usuario hasta tener ajustes.
const hour = new Date().getHours()
const greeting =
  hour < 6 || hour >= 21 ? t('Buenas noches') : hour < 14 ? t('Buenos días') : t('Buenas tardes')
</script>

<template>
  <div class="flex flex-col items-center gap-2 text-center">
    <template v-if="incognito">
      <h2 class="flex items-center gap-3 font-serif text-[2.125rem] leading-tight">
        <Ghost class="shrink-0" :size="32" :stroke-width="1.5" aria-hidden="true" />
        {{ t('Estás en modo incógnito') }}
      </h2>
    </template>
    <template v-else>
      <h2 class="flex items-center gap-3 font-serif text-[2.125rem] leading-tight">
        <!-- Logotipo propio de la app, nunca el spark de Anthropic. -->
        <img :src="logo" alt="" class="size-12 shrink-0 select-none" draggable="false" />
        {{ greeting }}
      </h2>
      <p class="font-serif text-lg text-muted">{{ t('¿En qué trabajamos hoy?') }}</p>
    </template>
  </div>
</template>
