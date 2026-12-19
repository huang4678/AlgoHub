import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, nextTick, type App as VueApp } from 'vue'
import { createPinia, disposePinia, type Pinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import App from '@/App.vue'
import { routes } from '@/router/routes'
import { useThemeStore } from '@/stores/theme'
import { useToast } from '@/stores/toast'
import * as problemApi from '@/api/problems'
import html from '../index.html?raw'

declare const jsdom: { window: Window }
let app: VueApp | undefined
let pinia: Pinia
beforeEach(() => {
  pinia = createPinia()
  // 使用当前 DOM 的存储，避免依赖 Node 的磁盘存储开关。
  vi.stubGlobal('localStorage', jsdom.window.localStorage)
  document.documentElement.dataset.theme = 'dark'
  localStorage.clear()
})
afterEach(() => {
  app?.unmount()
  app = undefined
  disposePinia(pinia)
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function mount(path: string) {
  // jsdom 不提供原生 dialog 操作。这里只测试打开、关闭及筛选逻辑。
  const router = createRouter({ history: createMemoryHistory(), routes })
  await router.push(path)
  app = createApp(App).use(pinia).use(router)
  app.mount(document.body.appendChild(document.createElement('div')))
  const dialog = document.querySelector('dialog')!
  dialog.close = () => {
    dialog.open = false
  }
  dialog.showModal = () => {
    dialog.open = true
  }
  return router
}

it('在首页、分库、题目和比赛间切换时复用顶栏，宽布局只给题库', async () => {
  const router = await mount('/')
  const header = document.querySelector('.header-inner')
  expect(header).toBeTruthy()
  expect(document.querySelector('.hero.enter svg')).toBeTruthy()
  expect(document.querySelector('.hero svg')?.outerHTML).toContain('var(--hero-mountain-shadow)')
  for (const [path, nav, wide] of [
    ['/problems', '题库', true],
    ['/problems/cf?group=Div.2&page=2', '题库', true],
    ['/problems/atc', '题库', true],
    ['/problems/luogu', '题库', true],
    ['/problems/local', '题库', true],
    ['/problem/CF1548B', '题库', false],
    ['/contests/4/problem/A', '训练赛', false],
    ['/contests/4/scoreboard', '训练赛', false],
    ['/contests/4/resolver', '训练赛', false],
    ['/lists/6', '训练题单', false],
    ['/submissions/2', '提交记录', false],
    ['/ranking', '排名', false],
    ['/', '首页', false],
  ] as const) {
    await router.push(path)
    await nextTick()
    expect(document.querySelector('.header-inner')).toBe(header)
    expect(document.querySelector('.event-nav [aria-current]')?.textContent).toBe(nav)
    expect(document.querySelector('main')?.classList.contains('wide')).toBe(wide)
    if (wide) expect(document.querySelectorAll('main nav [aria-current]')).toHaveLength(1)
  }
  expect(document.querySelector('.hero.enter')).toBeNull()
  expect(document.querySelector('.hero svg')).toBeTruthy()
})

it('个人中心重定向、登录注册和 404', async () => {
  const router = await mount('/profile')
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/profile/ArenaCoder'))
  for (const [path, name] of [
    ['/login', 'login'],
    ['/register', 'register'],
    ['/problems/other', 'not-found'],
  ] as const) {
    await router.push(path)
    expect(router.currentRoute.value.name).toBe(name)
    expect(document.querySelector('main h1')).toBeTruthy()
  }
})

it('快捷键打开页面查找，输入框打字不触发全局快捷键', async () => {
  const router = await mount('/ranking')
  const dialog = document.querySelector('dialog')!
  const input = dialog.querySelector('input')!
  const slash = () => new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true })
  input.dispatchEvent(slash())
  expect(dialog.open).toBe(false)
  window.dispatchEvent(slash())
  expect(dialog.open).toBe(true)
  input.value = 'AtCoder'
  input.dispatchEvent(new Event('input'))
  await nextTick()
  expect(dialog.querySelector('a')?.getAttribute('href')).toBe('/problems/atc')
  await router.push('/problems/atc')
  expect(dialog.open).toBe(false)
})

function boot() {
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1]
  if (!script) throw new Error('缺少首屏主题脚本')
  expect(html.indexOf(script)).toBeLessThan(html.indexOf('<style>'))
  window.eval(script)
}
it.each([
  ['light', 'light'],
  ['dark', 'dark'],
  ['system', 'light'],
  ['invalid', 'dark'],
] as const)('首屏与 Pinia 一致，存储值为 %s', (mode, expected) => {
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: true }))
  localStorage.setItem('arena-theme', mode)
  boot()
  expect(document.documentElement.dataset.theme).toBe(expected)
  expect(useThemeStore(pinia).theme).toBe(expected)
})
it('按钮切换、刷新及跨标签同步', async () => {
  await mount('/lists')
  document.querySelector<HTMLButtonElement>('.theme-toggle')!.click()
  await nextTick()
  expect(localStorage.getItem('arena-theme')).toBe('light')
  expect(document.documentElement.dataset.theme).toBe('light')
  document.documentElement.dataset.theme = 'dark'
  boot()
  expect(document.documentElement.dataset.theme).toBe('light')
  localStorage.removeItem('arena-theme')
  window.dispatchEvent(new StorageEvent('storage', { key: 'arena-theme' }))
  expect(document.documentElement.dataset.theme).toBe('dark')
})
it('存储被禁用时仍能切换主题', () => {
  const fail = () => {
    throw new Error('storage disabled')
  }
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(fail)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(fail)
  boot()
  const store = useThemeStore(pinia)
  expect(store.theme).toBe('dark')
  store.toggle()
  expect(document.documentElement.dataset.theme).toBe('light')
})

function press(target: EventTarget, key: string, options: KeyboardEventInit = {}) {
  target.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, ...options }),
  )
}
function searchFor(value: string) {
  const input = document.querySelector('dialog input') as HTMLInputElement
  input.value = value
  input.dispatchEvent(new Event('input'))
  return input
}
it('搜索结果键盘循环、输入法回车、焦点与跳转', async () => {
  const router = await mount('/lists')
  const trigger = document.querySelector<HTMLButtonElement>('.top-search')!
  trigger.focus()
  press(trigger, '/')
  const dialog = document.querySelector('dialog')!
  const input = searchFor('CF1548D')
  await vi.waitFor(() => expect(dialog.querySelectorAll('[role=option]')).toHaveLength(2))
  expect(document.activeElement).toBe(input)
  expect(input.getAttribute('aria-activedescendant')).toBe('quick-option-0')
  press(input, 'ArrowUp')
  await nextTick()
  expect(input.getAttribute('aria-activedescendant')).toBe('quick-option-1')
  expect(dialog.querySelector('[aria-selected=true]')?.textContent).toContain('CF1548D2')
  press(input, 'ArrowDown')
  await nextTick()
  expect(input.getAttribute('aria-activedescendant')).toBe('quick-option-0')
  press(input, 'Enter', { isComposing: true })
  expect(dialog.open).toBe(true)
  press(input, 'Escape')
  await nextTick()
  expect(document.activeElement).toBe(trigger)
  expect(input.hasAttribute('aria-activedescendant')).toBe(false)
  trigger.click()
  searchFor('cf 1548 b')
  press(input, 'Enter')
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/problem/CF1548B'))
  expect(dialog.open).toBe(false)
  await vi.waitFor(() =>
    expect(document.querySelector('main h1')?.textContent).toBe('Integers Have Friends'),
  )
  expect(document.querySelector('main')?.textContent).toContain('#0002')
  expect(document.querySelector('main')?.textContent).toContain('Codeforces')
  await router.push('/problem/ABC340D')
  await vi.waitFor(() =>
    expect(document.querySelector('main h1')?.textContent).toBe('Super Takahashi Bros.'),
  )
  expect(document.querySelector('main')?.textContent).toContain('425 分')
  await router.push('/problem/NOTFOUND')
  await vi.waitFor(() =>
    expect(document.querySelector('main')?.textContent).toContain('题目不存在'),
  )
})
it('搜索保留旧行但不可误选，回车等待最新结果，展示号与跳转 ID 分离', async () => {
  const router = await mount('/lists')
  press(window, '/')
  const input = searchFor('CF1548B')
  const option = () => document.querySelector<HTMLAnchorElement>('dialog [role=option]')
  await vi.waitFor(() => expect(option()?.textContent).toContain('CF1548B'))
  const page = await problemApi.getProblems({ q: 'ABC340D' })
  page.items[0]!.displayId = 'ABC-340-D'
  let finish!: (value: typeof page) => void
  const pending = new Promise<typeof page>((resolve) => {
    finish = resolve
  })
  vi.spyOn(problemApi, 'getProblems').mockReturnValueOnce(pending)
  searchFor('ABC340D')
  await nextTick()
  expect(option()?.textContent).toContain('CF1548B')
  expect(option()?.getAttribute('aria-disabled')).toBe('true')
  expect(option()?.hasAttribute('href')).toBe(false)
  expect(input.hasAttribute('aria-activedescendant')).toBe(false)
  option()!.click()
  press(input, 'Enter')
  await nextTick()
  expect(router.currentRoute.value.path).toBe('/lists')
  expect(document.querySelector('dialog')!.open).toBe(true)
  finish(page)
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/problem/ABC340D'))
  vi.spyOn(problemApi, 'getProblem').mockResolvedValueOnce(page.items[0]!)
  await router.push('/lists')
  await router.push('/problem/ABC340D')
  await vi.waitFor(() =>
    expect(document.querySelector('main .info')?.textContent).toContain('ABC-340-D'),
  )
})
it('全局提示自动消失，后来的消息拥有独立倒计时', async () => {
  await mount('/lists')
  vi.useFakeTimers()
  const toast = useToast(pinia)
  toast.show('第一次')
  await vi.advanceTimersByTimeAsync(3000)
  toast.show('第二次')
  await vi.advanceTimersByTimeAsync(1000)
  expect(document.querySelector('.toast')?.textContent).toContain('第二次')
  await vi.advanceTimersByTimeAsync(3000)
  expect(document.querySelector('.toast')).toBeNull()
})
it('无结果不跳转，重新搜索时恢复首项，页面仍可直达', async () => {
  const router = await mount('/ranking')
  press(window, '/')
  const input = searchFor('查无此题_xyz')
  await vi.waitFor(() =>
    expect(document.querySelector('dialog [role=status]')?.textContent).toContain('没有匹配'),
  )
  expect(input.hasAttribute('aria-activedescendant')).toBe(false)
  press(input, 'Enter')
  expect(router.currentRoute.value.path).toBe('/ranking')
  searchFor('训练赛')
  await nextTick()
  press(input, 'Enter')
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/contests'))
})
it('斜杠不打断编辑器、输入法或其他弹窗', async () => {
  await mount('/contests/4/resolver')
  const dialog = document.querySelector('dialog')!
  const editor = document.body.appendChild(document.createElement('div'))
  editor.className = 'cm-editor'
  press(editor, '/')
  editor.className = ''
  editor.setAttribute('contenteditable', 'true')
  press(editor, '/')
  press(window, '/', { isComposing: true })
  press(window, '/', { ctrlKey: true })
  press(window, '/', { metaKey: true })
  press(window, '/', { altKey: true })
  const modal = document.body.appendChild(document.createElement('dialog'))
  modal.open = true
  press(window, '/')
  expect(dialog.open).toBe(false)
  modal.open = false
  press(window, '/')
  expect(dialog.open).toBe(true)
})
it('首页换批、收藏、进详情再返回、读回持久化数据和操作失败回滚', async () => {
  const router = await mount('/')
  const ids = () =>
    Array.from(document.querySelectorAll('.pick h3 a'), (a) => a.getAttribute('href')!)
  const favorite = () => document.querySelector<HTMLButtonElement>('main .favorite')!
  await vi.waitFor(() => expect(favorite()?.disabled).toBe(false))
  const initial = ids()
  expect(initial).toHaveLength(3)
  document.querySelector<HTMLButtonElement>('.refresh')!.click()
  await nextTick()
  const next = ids()
  expect(next).toHaveLength(3)
  expect(next.some((p) => initial.includes(p))).toBe(false)
  favorite().click()
  await vi.waitFor(() => expect(favorite().getAttribute('aria-pressed')).toBe('true'))
  expect(ids()).toEqual(next)
  await router.push(next[0]!)
  await vi.waitFor(() => expect(favorite()?.getAttribute('aria-pressed')).toBe('true'))
  const { getFavorites } = await import('@/api/favorites')
  const { useAuthStore } = await import('@/stores/auth')
  const me = useAuthStore(pinia).user!
  expect(await getFavorites(me.id)).toContain(next[0]!.split('/').at(-1))
  expect(await getFavorites('other')).toEqual([])
  expect(await getFavorites(null)).toEqual([])
  favorite().click()
  await vi.waitFor(() => expect(favorite().getAttribute('aria-pressed')).toBe('false'))
  await router.push('/')
  await nextTick()
  expect(ids()).toEqual(next)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('unavailable')
  })
  favorite().click()
  await vi.waitFor(() =>
    expect(document.querySelector('.toast [role=alert]')?.textContent).toContain('未保存'),
  )
  expect(favorite().getAttribute('aria-pressed')).toBe('false')
  expect(document.querySelector('.pick [role=alert]')).toBeNull()
  document.querySelector<HTMLButtonElement>('.toast button')!.click()
  await nextTick()
  expect(document.querySelector('.toast')).toBeNull()
  favorite().click()
  await vi.waitFor(() => expect(document.querySelector('.toast')).toBeTruthy())
  await router.push(next[0]!)
  await router.push('/')
  expect(document.querySelector('.toast')).toBeNull()
})
it('日夜切换复用同一幅山景，亮色隐藏流星，暗色隐藏飞鸟', async () => {
  const css = (await import('@/components/common/AlpineHero.vue?raw')).default
    .split('<style>')[1]!
    .split('</style>')[0]!
  const style = document.createElement('style')
  style.textContent = css
  document.head.append(style)
  try {
    const router = await mount('/')
    const art = document.querySelector('.hero .alps')!
    expect(art.getAttribute('viewBox')).toBe('0 0 1224 290')
    expect(art.getAttribute('preserveAspectRatio')).toBe('xMidYMid meet')
    const disc = art.querySelector('circle.sun-disc')!
    const glow = art.querySelector('circle[fill="url(#glow)"]')!
    for (const axis of ['cx', 'cy']) {
      expect(disc.getAttribute(axis)).toEqual(glow.getAttribute(axis))
    }
    expect(Number(glow.getAttribute('r'))).toBeGreaterThan(Number(disc.getAttribute('r')))
    const stars = art.querySelector('.stars')!
    const birds = art.querySelector('.birds')!
    expect(stars.querySelector('.meteor')).toBeTruthy()
    expect(getComputedStyle(birds).display).toBe('none')
    expect(getComputedStyle(stars).display).not.toBe('none')
    useThemeStore(pinia).toggle()
    await nextTick()
    expect(document.querySelector('.hero .alps')).toBe(art)
    expect(art.querySelector('.sun-disc')).toBe(disc)
    expect(art.querySelector('circle[fill="url(#glow)"]')).toBe(glow)
    expect(getComputedStyle(stars).display).toBe('none')
    expect(getComputedStyle(birds).display).toBe('block')
    await router.push('/lists')
    await router.push('/')
    expect(document.querySelector('.hero.enter')).toBeNull()
    expect(document.querySelector('.hero .alps')?.childElementCount).toBe(art.childElementCount)
  } finally {
    style.remove()
  }
})
