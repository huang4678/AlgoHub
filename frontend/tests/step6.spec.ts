import { afterEach, beforeEach, it, expect, vi } from 'vitest'
import { createApp, nextTick, type App as VueApp } from 'vue'
import { createPinia, disposePinia, type Pinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { routes } from '@/router/routes'
import App from '@/App.vue'
import {
  aggregateActivity,
  dateRange,
  knownTags,
  longestStreak,
  offsetDay,
  shanghaiDay,
  tagName,
  topicColor,
} from '@/utils/activity'
import { problems } from '@/api/mock/data/problems'
import { submissions } from '@/api/mock/data/submissions'
import { getActivity } from '@/api/users'
import { createSubmission, getSubmissions } from '@/api/submissions'
import { useAuthStore } from '@/stores/auth'
import { useFavoritesStore } from '@/stores/favorites'
import { draftKey } from '@/utils/draft'
import { valid } from '@/api/validate'
declare const jsdom: { window: Window }
let app: VueApp | undefined, pinia: Pinia
beforeEach(() => {
  vi.stubGlobal('localStorage', jsdom.window.localStorage)
  vi.stubGlobal('sessionStorage', jsdom.window.sessionStorage)
  localStorage.clear()
  sessionStorage.clear()
  pinia = createPinia()
})
afterEach(() => {
  app?.unmount()
  app = undefined
  disposePinia(pinia)
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
const get = (selector: string) => document.querySelector<HTMLElement>('main ' + selector)!
const wait = (selector: string) =>
  vi.waitFor(() => expect(get(selector)).toBeTruthy(), { timeout: 5000 })
async function mount(path: string) {
  const router = createRouter({ history: createMemoryHistory(), routes })
  await router.push(path)
  app = createApp(App).use(pinia).use(router)
  app.mount(document.body.appendChild(document.createElement('div')))
  return router
}
it('上海午夜、重复练习、多标签与跨年统计', () => {
  const base = submissions[0]!
  const rows = [
    { ...base, submittedAt: '2024-12-31T15:59:00Z' },
    { ...base, submittedAt: '2024-12-31T16:00:00Z' },
    { ...base, submittedAt: '2024-12-31T16:01:00Z' },
    { ...base, problemId: 'B', submittedAt: '2024-12-31T16:02:00Z' },
    { ...base, problemId: 'C', submittedAt: '2024-12-31T16:03:00Z', verdict: 'WA' as const },
  ]
  const data = aggregateActivity(
    rows,
    (id) => (id === 'B' ? ['图论'] : ['图论', '贪心', '图论']),
    '2025-01-01',
    '2025-12-31',
    '2025-12-31',
  )
  expect(data.days).toHaveLength(1)
  expect(data.days[0]?.solved).toBe(2)
  expect(data.longest).toBe(2)
  expect(data.all).toEqual({
    solved: 2,
    topics: [
      { tag: '图论', count: 2 },
      { tag: '贪心', count: 1 },
    ],
  })
  expect(valid.activity(data)).toBe(true)
  expect(longestStreak(['2024-03-01', '2024-02-28', '2024-02-29'])).toBe(3)
  expect(dateRange('2025-01-01', 2024)).toEqual({ from: '2024-01-01', to: '2024-12-31' })
  expect(dateRange('2024-12-31', 0).from).toBe('2024-01-02')
})
it('现有题库的全部标签均有中文名和稳定颜色', () => {
  for (const tag of new Set(problems.flatMap((p) => p.tags))) {
    expect(knownTags).toContain(tagName(tag))
    expect(tagName(tag)).not.toMatch(/[A-Za-z]/)
  }
  expect(topicColor('未知标签')).toBe(topicColor('未知标签'))
})
it('图表联动、空日期、年份切换、非计分比赛与不同用户隔离', async () => {
  const router = await mount('/profile')
  await wait('.activity')
  expect(document.querySelectorAll('[data-day]')).toHaveLength(365)
  expect(get('.ring').textContent).toContain('累计通过')
  const today = shanghaiDay()
  get('[data-day="' + today + '"]').click()
  await nextTick()
  expect(get('.ring').textContent).toContain(today)
  expect(get('.ring strong').textContent).toContain('2')
  get('[data-day="' + offsetDay(today, -1) + '"]').click()
  await nextTick()
  expect(get('.topics').textContent).toContain('当天暂无通过')
  const year = get('.activity select') as HTMLSelectElement
  year.value = String(Number(today.slice(0, 4)) - 1)
  year.dispatchEvent(new Event('change'))
  await vi.waitFor(() => expect(get('[data-day="' + year.value + '-01-01"]')).toBeTruthy())
  expect(get('.ring').textContent).toContain('累计通过')
  expect(document.querySelectorAll('.plot button')).toHaveLength(7)
  const select = get('.chart select') as HTMLSelectElement
  select.selectedIndex = 1
  select.dispatchEvent(new Event('change'))
  await nextTick()
  expect(document.querySelectorAll('.plot .unrated')).toHaveLength(2)
  get('.plot .unrated').click()
  await nextTick()
  expect(get('.detail').textContent).toContain('不计分')
  await router.push('/profile/NorthWind')
  await wait('.topics')
  expect(get('h1').textContent).toBe('NorthWind')
  expect(get('.topics').textContent).toContain('暂无通过记录')
  expect(get('.identity button')).toBeNull()
  await router.push('/profile/Missing')
  await wait('[role=alert]')
  expect(get('.profile')).toBeNull()
})
it('本机注册、重新登录、账号切换、封榜提交与练习统计', async () => {
  const auth = useAuthStore(pinia)
  await auth.load()
  const favorites = useFavoritesStore(pinia)
  const initial = auth.user!.id
  await auth.logout()
  expect(auth.user).toBeNull()
  const credentials = { handle: 'PlayerOne', password: 'demo-only-9876' }
  await auth.login(credentials, true)
  const id = auth.user!.id
  expect(id).not.toBe(initial)
  expect(localStorage.getItem('oj:mock:accounts')).not.toContain(credentials.password)
  expect(draftKey(id, 'T1002', 'cpp17')).not.toBe(draftKey(initial, 'T1002', 'cpp17'))
  await vi.waitFor(() => expect(favorites.ready).toBe(true))
  await favorites.toggle('T1002')
  const today = shanghaiDay()
  const input = { problemId: 'T1002', language: 'cpp17' as const, sourceCode: 'demo' }
  await createSubmission({ ...input, contestId: '5' })
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3000)
  expect((await getActivity(credentials.handle, today, today)).all.solved).toBe(0)
  await createSubmission(input)
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3000)
  expect((await getActivity(credentials.handle, today, today)).all.solved).toBe(1)
  await auth.logout()
  expect(favorites.ids.size).toBe(0)
  await expect(auth.login({ ...credentials, password: 'incorrect' })).rejects.toMatchObject({
    status: 401,
  })
  await auth.login(credentials)
  expect(auth.user?.id).toBe(id)
  expect((await getSubmissions()).total).toBe(2)
  await vi.waitFor(() => expect(favorites.ids.has('T1002')).toBe(true))
  await auth.logout()
  await auth.login(credentials, false, true)
  expect(auth.user?.id).toBe(initial)
  expect((await getSubmissions()).total).toBe(submissions.length)
  expect(favorites.ids.size).toBe(0)
})
it('游客直达个人中心跳到登录页，演示登录和退出可往返', async () => {
  sessionStorage.setItem('oj:mock:viewer', '')
  const router = await mount('/profile')
  await wait('form .btn[type=button]')
  get('form .btn[type=button]').click()
  await wait('.identity button')
  expect(router.currentRoute.value.path).toBe('/profile/ArenaCoder')
  get('.identity button').click()
  await wait('form')
  expect(router.currentRoute.value.name).toBe('login')
})
