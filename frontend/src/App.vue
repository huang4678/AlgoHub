<script setup lang="ts">
import { ref, onUnmounted } from 'vue'
import { useRecommendationsStore } from '@/stores/recommendations'
import { useRoute } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import DefaultLayout from '@/layouts/DefaultLayout.vue'
import BlankLayout from '@/layouts/BlankLayout.vue'
import AppToast from '@/components/common/AppToast.vue'
import { useSubmissionsStore } from '@/stores/submissions'
import { loadMock } from '@/api/client'
import { canAccessRoute } from '@/utils/permissions'
const route = useRoute()
useSubmissionsStore()
const auth = useAuthStore()
void auth.ensureReady()
const refresh = ref(0)
if (loadMock) {
  const rec = useRecommendationsStore()
  function published(e: StorageEvent) {
    if (e.key === 'oj:mock:access:v1' && auth.user) {
      const id = auth.user.id
      try {
        const previous = JSON.parse(e.oldValue ?? '{}')[id]
        const next = JSON.parse(e.newValue ?? '{}')[id]
        if (e.newValue && JSON.stringify(previous) === JSON.stringify(next)) return
      } catch {
        // 存储异常时重新校验当前会话。
      }
      void auth.load().then(() => {
        if (route.meta.layout !== 'admin') refresh.value++
      })
      return
    }
    if (
      e.key === 'oj:mock:judgements:v1' &&
      [
        'submissions',
        'contest',
        'scoreboard',
        'resolver',
        'profile',
        'list',
        'lists',
        'problems',
        'ranking',
      ].includes(String(route.name))
    )
      refresh.value++
    if (e.key === 'oj:mock:ratings:v1') {
      if (route.meta.layout !== 'admin') refresh.value++
      if (auth.user && loadMock)
        void loadMock().then((api) => {
          const u = api.getCurrentUser()
          if (u && auth.user?.id === u.id) auth.user.rating = u.rating
        })
    }
    if (e.key === 'oj:mock:lists:v1' && ['list', 'lists'].includes(String(route.name)))
      refresh.value++
    if (e.key !== 'oj:mock:published') return
    rec.reset()
    if (
      route.meta.layout !== 'admin' &&
      ['home', 'problems', 'problem', 'list', 'lists'].includes(String(route.name))
    )
      refresh.value++
  }
  window.addEventListener('storage', published)
  onUnmounted(() => window.removeEventListener('storage', published))
}
</script>
<template>
  <template v-if="route.meta.layout === 'admin'">
    <RouterView v-if="auth.ready && canAccessRoute(auth.user, route)" :key="auth.epoch" />
  </template>
  <BlankLayout v-else-if="route.meta.layout === 'blank'"><RouterView /></BlankLayout>
  <DefaultLayout v-else>
    <RouterView v-if="loadMock || auth.ready || auth.failed" :key="auth.epoch + '-' + refresh" />
    <div v-else class="empty" role="status">正在恢复会话…</div>
  </DefaultLayout>
  <AppToast />
</template>
