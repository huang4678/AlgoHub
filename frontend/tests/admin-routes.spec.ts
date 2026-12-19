import { it, expect, vi, afterEach, beforeEach } from 'vitest'
import { createPinia, disposePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createApp, type App as VueApp, nextTick } from 'vue'
import { routes } from '@/router/routes'
import { installGuards, safeReturn } from '@/router/guards'
import { menuFor } from '@/router/adminRoutes'
import { useAuthStore } from '@/stores/auth'
import * as api from '@/api/auth'
import { demoAccounts } from '@/api/mock/data/users'
import { createSubmission } from '@/api/submissions'
import { ApiError, request, restoreSession, setSession } from '@/api/client'
import App from '@/App.vue'
declare const jsdom: { window: Window }
const create = () => createRouter({ history: createMemoryHistory(), routes })
let pinia: ReturnType<typeof createPinia>,
  router: ReturnType<typeof create>,
  dispose: () => void,
  app: VueApp | undefined
const demo = (id: string) => sessionStorage.setItem('oj:mock:viewer', id)
const get = (selector: string) => document.querySelector<HTMLElement>(selector)!
const wait = (selector: string) =>
  vi.waitFor(() => expect(get(selector)).toBeTruthy(), { timeout: 4000 })
async function mount(path: string) {
  await router.push(path)
  app = createApp(App).use(pinia).use(router)
  app.mount(document.body.appendChild(document.createElement('div')))
  await nextTick()
}
beforeEach(() => {
  vi.stubGlobal('sessionStorage', jsdom.window.sessionStorage)
  vi.stubGlobal('localStorage', jsdom.window.localStorage)
  sessionStorage.clear()
  localStorage.clear()
  pinia = createPinia()
  router = create()
  dispose = installGuards(router, pinia)
})
afterEach(() => {
  dispose()
  app?.unmount()
  app = undefined
  disposePinia(pinia)
  document.body.replaceChildren()
  setSession()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
it.each([
  ['u1', '/admin', '/forbidden'],
  ['u2', '/admin/users', '/forbidden'],
  ['u2', '/admin/contests', '/admin/contests'],
  ['u3', '/admin/roles', '/forbidden'],
  ['u3', '/admin/settings', '/forbidden'],
  ['u3', '/admin/audit-logs', '/forbidden'],
  ['u3', '/admin/audit', '/forbidden'],
  ['u4', '/admin/audit', '/admin/audit-logs'],
  ['u3', '/admin/users', '/admin/users'],
  ['u4', '/admin/settings', '/admin/settings'],
  ['u5', '/admin', '/account-status'],
  ['u6', '/submissions', '/account-status'],
] as const)('%s 直达 %s 跳转 %s', async (id, from, to) => {
  demo(id)
  await router.push(from)
  expect(router.currentRoute.value.path).toBe(to)
})
it('会话恢复只执行一次，首屏等待完成再打开后台', async () => {
  let finish!: (user: (typeof demoAccounts)[number]) => void
  const spy = vi
    .spyOn(api, 'resume')
    .mockImplementation(() => new Promise((resolve) => (finish = resolve)))
  const auth = useAuthStore(pinia)
  const nav = router.push('/admin/settings')
  const ready = auth.ensureReady()
  await nextTick()
  expect(auth.phase).toBe('loading')
  finish(demoAccounts[3]!)
  await Promise.all([nav, ready])
  expect(spy).toHaveBeenCalledTimes(1)
  expect(router.currentRoute.value.name).toBe('admin-settings')
})
it('恢复失败进入重试页面，不会误判游客或重复请求', async () => {
  demo('u4')
  const spy = vi.spyOn(api, 'resume').mockRejectedValueOnce(new Error('network'))
  await mount('/admin/settings')
  expect(router.currentRoute.value.name).toBe('session-error')
  expect(spy).toHaveBeenCalledTimes(1)
  get('main .primary').click()
  await wait('.console')
  expect(router.currentRoute.value.path).toBe('/admin/settings')
  expect(spy).toHaveBeenCalledTimes(2)
})
it('游客登录后返回原路由并保留查询，后台与前台互通', async () => {
  demo('')
  await mount('/admin/problems?page=2')
  expect(router.currentRoute.value.name).toBe('login')
  await wait('[data-demo=u2]')
  get('[data-demo=u2]').click()
  await wait('.console')
  expect(router.currentRoute.value.fullPath).toBe('/admin/problems?page=2')
  expect(get('aside').textContent).not.toContain('系统设置')
  get('.return').click()
  await wait('.admin-entry')
  get('.admin-entry').click()
  await wait('.banner')
  expect(get('.banner').textContent).toContain('NorthWind')
})
it('菜单与路由统一，角色变化立即撤下受限页面并取消后台请求', async () => {
  demo('u4')
  await mount('/admin/settings')
  const auth = useAuthStore(pinia)
  expect(menuFor(router, auth.user)).toHaveLength(13)
  let signal: AbortSignal | undefined
  vi.stubGlobal(
    'fetch',
    vi.fn((_url: string, init: RequestInit) => {
      signal = init.signal!
      return Promise.resolve(Response.json({}))
    }),
  )
  await request('/admin/ping', () => true)
  const epoch = auth.epoch
  auth.user!.role = 'ta'
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/forbidden'))
  expect(get('.console')).toBeNull()
  expect(signal?.aborted).toBe(true)
  expect(auth.epoch).toBeGreaterThan(epoch)
  expect(menuFor(router, auth.user).map((item) => item.path)).toEqual([
    '',
    'problems',
    'lists',
    'contests',
    'submissions',
  ])
  expect(menuFor(router, demoAccounts[2]!)).toHaveLength(9)
})
it('同一用户刷新令牌后同步新身份，撤销后台权限，取消原管理写请求重放', async () => {
  demo('u3')
  await router.push('/admin/users')
  const auth = useAuthStore(pinia)
  setSession('old', auth.user!.id)
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(
      Response.json({ user: { ...auth.user, role: 'member' }, accessToken: 'new' }),
    )
  vi.stubGlobal('fetch', fetcher)
  await expect(request('/admin/save', () => true, { method: 'POST' })).rejects.toMatchObject({
    name: 'AbortError',
  })
  expect(fetcher).toHaveBeenCalledTimes(2)
  expect(auth.user?.role).toBe('member')
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/forbidden'))
})
it('刷新时禁用账号，清空登录信息并显示禁用提示', async () => {
  demo('u3')
  await mount('/admin')
  const auth = useAuthStore(pinia)
  setSession('old', auth.user!.id)
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        Response.json({ user: { ...auth.user, status: 'disabled' }, accessToken: 'new' }),
      ),
  )
  await expect(restoreSession()).rejects.toMatchObject({ status: 403 })
  await wait('main [role=status]')
  expect(auth.user).toBeNull()
  expect(get('main').textContent).toContain('已禁用')
})
it.each(['u5', 'u6', 'u7'])('受限演示账号 %s 不允许提交或进入后台，可浏览题库', async (id) => {
  demo('')
  await mount('/login')
  await wait('[data-demo=' + id + ']')
  get('[data-demo=' + id + ']').click()
  await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('account-status'))
  await expect(
    createSubmission({ problemId: 'T1001', language: 'cpp17', sourceCode: 'x' }),
  ).rejects.toMatchObject({ status: id === 'u7' ? 401 : 403 })
  await router.push('/admin')
  expect(router.currentRoute.value.name).toBe('account-status')
  await router.push('/problems')
  expect(router.currentRoute.value.name).toBe('problems')
  expect(get('.admin-entry')).toBeNull()
})
it.each([
  ['/login', 403, '该账号已被禁用，请联系管理员'],
  ['/login', 401, '用户名或密码错误'],
  ['/register', 403, '暂时无法完成，请重试'],
  ['/register', 409, '该用户名已被使用'],
] as const)('%s 返回 %i 时显示对应提示', async (path, status, expected) => {
  demo('')
  vi.spyOn(api, 'authenticate').mockRejectedValueOnce(new ApiError(status))
  await mount(path)
  await wait('.auth form')
  for (const input of document.querySelectorAll<HTMLInputElement>('.auth input')) {
    input.value = 'TestOnly123'
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  get('.auth form').dispatchEvent(new Event('submit', { cancelable: true }))
  await wait('.auth [role=alert]')
  expect(get('.auth [role=alert]').textContent).toBe(expected)
  expect(router.currentRoute.value.path).toBe(path)
})
it.each(['/admin/settings', '/ranking'])('%s 可通过首个链接跳过导航并聚焦正文', async (path) => {
  demo('u4')
  await mount(path)
  const link = get('a.skip-link')
  expect(link).toBe(get('a[href],button,input,select,textarea,[tabindex="0"]'))
  expect(link.getAttribute('href')).toBe('#main')
  const main = get('main#main')
  expect(main.getAttribute('tabindex')).toBe('-1')
  link.focus()
  link.click()
  expect(document.activeElement).toBe(main)
  expect(router.currentRoute.value.fullPath).toBe(path)
})
it('登录回跳只允许已知站内页面', () => {
  for (const bad of [
    'https://example.org',
    '//example.org',
    '/\\example.org',
    '/login',
    '/forbidden',
    '/admin/unknown',
    '/account-status',
  ])
    expect(safeReturn(router, bad)).toBeUndefined()
  expect(safeReturn(router, '/admin/contests?q=x')).toBe('/admin/contests?q=x')
})
