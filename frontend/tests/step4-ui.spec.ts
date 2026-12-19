import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, nextTick, type App as VueApp } from 'vue'
import { createPinia, disposePinia, type Pinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { routes } from '@/router/routes'
import { useSubmissionsStore } from '@/stores/submissions'
import * as users from '@/api/users'
import * as lists from '@/api/lists'
import * as submissions from '@/api/submissions'
import App from '@/App.vue'

declare const jsdom: { window: Window }
let app: VueApp, pinia: Pinia
const el = (selector: string) => document.querySelector<HTMLElement>(selector)!
const wait = (selector: string) =>
  vi.waitFor(() => expect(el(selector)).toBeTruthy(), { timeout: 5000 })
const rows = () => Array.from(document.querySelectorAll<HTMLElement>('main section.panel tbody tr'))
beforeEach(() => {
  vi.stubGlobal('localStorage', jsdom.window.localStorage)
  localStorage.clear()
  pinia = createPinia()
  if (!Range.prototype.getClientRects)
    Object.defineProperties(Range.prototype, {
      getClientRects: { value: () => [], configurable: true },
      getBoundingClientRect: { value: () => new DOMRect(), configurable: true },
    })
})
afterEach(() => {
  app?.unmount()
  disposePinia(pinia)
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
async function mount(path: string) {
  const router = createRouter({ history: createMemoryHistory(), routes })
  await router.push(path)
  app = createApp(App).use(pinia).use(router)
  app.mount(document.body.appendChild(document.createElement('div')))
  return router
}
it('题单总览和详情跳转，判定更新进度，题目顺序稳定', async () => {
  const router = await mount('/lists')
  await wait('.grid .card')
  expect(document.querySelectorAll('.card')).toHaveLength(3)
  el('.card[href="/lists/3"]').click()
  await wait('.detail .meter')
  expect(router.currentRoute.value.path).toBe('/lists/3')
  expect(
    Array.from(document.querySelectorAll('main .name a')).map((e) => e.getAttribute('href')),
  ).toEqual(['/problem/CF1525D', '/problem/T1002', '/problem/T1004'])
  const before = Number(el('.meter b').textContent)
  await useSubmissionsStore(pinia).send(
    { problemId: 'T1002', language: 'python3', sourceCode: 'print(1)' },
    'AC',
  )
  await vi.waitFor(() => expect(Number(el('.meter b')?.textContent)).toBe(before + 1), {
    timeout: 5000,
  })
  expect(el('main tbody tr:nth-child(2) .status').getAttribute('aria-label')).toBe('已通过')
  await router.push('/lists/not-found')
  await wait('main [role=alert]')
  expect(el('main [role=alert]').textContent).toContain('未找到')
  expect(el('main .detail')).toBeNull()
}, 10000)
it('空题单无 NaN，零进度正常显示', async () => {
  vi.spyOn(lists, 'getList').mockResolvedValue({
    id: 'empty',
    name: '空题单',
    description: '',
    problemIds: [],
    solvedCount: 0,
    totalCount: 0,
  })
  vi.spyOn(lists, 'getListProblems').mockResolvedValue({
    items: [],
    total: 0,
    page: 1,
    pageSize: 20,
  })
  await mount('/lists/empty')
  await wait('main .empty')
  expect(el('main').textContent).not.toMatch(/NaN|0\s*\/\s*0/)
  expect(el('main .track').getAttribute('aria-valuenow')).toBe('0')
})
it('排名分页、搜索保持总榜名次和当前用户高亮，空状态可恢复', async () => {
  const router = await mount('/ranking')
  await wait('main tbody')
  expect(rows()).toHaveLength(10)
  const wrap = el('main .table-wrap')
  expect(wrap?.querySelector('table[aria-label=选手排名]')).toBeTruthy()
  expect(wrap.tabIndex).toBe(0)
  expect(wrap.contains(el('main [aria-label=下一页]'))).toBe(false)
  expect(el('main tr.self a').getAttribute('href')).toBe('/profile/ArenaCoder')
  const name = el('main a[href="/profile/MintTea"]')
  const rank = name.closest('tr')!.querySelector('.place')!.textContent
  expect(name.dataset.ratingTone).toBe('blue')
  expect(name.closest('tr')!.querySelector('.score')!.getAttribute('data-rating-tone')).toBe('blue')
  el('main [aria-label=下一页]').click()
  await vi.waitFor(() => expect(rows()).toHaveLength(2))
  expect(router.currentRoute.value.query.page).toBe('2')
  const input = el('main input') as HTMLInputElement
  input.value = 'mint'
  input.dispatchEvent(new Event('input'))
  await vi.waitFor(() => expect(rows()).toHaveLength(1))
  expect(router.currentRoute.value.query).toEqual({ q: 'mint' })
  expect(el('main .place').textContent).toBe(rank)
  await router.push('/ranking?q=does-not-exist')
  await wait('main .empty button')
  el('main .empty button').click()
  await vi.waitFor(() => expect(rows()).toHaveLength(10))
})
it('首次加载显示骨架，错误重试成功，筛选保留旧行，迟到请求不会覆盖新结果', async () => {
  let resolve!: (page: Awaited<ReturnType<typeof users.getRanking>>) => void
  const deferred = new Promise<Awaited<ReturnType<typeof users.getRanking>>>((done) => {
    resolve = done
  })
  const api = vi.spyOn(users, 'getRanking').mockReturnValueOnce(deferred)
  const router = await mount('/ranking')
  await wait('.skeleton')
  api.mockRejectedValueOnce(new Error('network'))
  await router.push('/ranking?q=Mint')
  await wait('main [role=alert] button')
  expect(api.mock.calls[0]![1]?.aborted).toBe(true)
  el('main [role=alert] button').click()
  await wait('main tbody')
  expect(el('main tbody').textContent).toContain('MintTea')
  api.mockReturnValueOnce(deferred)
  await router.push('/ranking?q=u')
  expect(el('main tbody').textContent).toContain('MintTea')
  await router.push('/ranking?q=Koi')
  await vi.waitFor(() => expect(el('main tbody').textContent).toContain('Koi'))
  resolve({ items: [], page: 1, total: 0, pageSize: 10 })
  await nextTick()
  expect(el('main tbody').textContent).toContain('Koi')
})
it('提交详情抽屉支持直达、复制、纯文本切换、编译错误、测试点和关闭恢复筛选', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  const source = '<script>alert(1)</script>\nint main(){}'
  const first = (await submissions.getSubmissions({ verdict: 'CE' })).items[0]!
  vi.spyOn(submissions, 'getSubmissionDetail').mockResolvedValue({
    ...first,
    sourceCode: source,
    compileMessage: '<img src=x onerror=bad()>',
    testCases: [{ index: 1, verdict: 'WA', timeUsedMs: 0, memoryUsedKb: 0 }],
  })
  const router = await mount('/submissions?verdict=CE&language=cpp17')
  await wait('main tbody tr')
  const trigger = el('main tbody a[aria-haspopup=dialog]')
  rows()[0]!.click()
  await wait('.drawer[open] .cm-content')
  expect(router.currentRoute.value.path).toBe('/submissions/' + first.id)
  expect(el('.drawer .diagnostic').textContent).toContain('<img')
  expect(el('.drawer img,.drawer script')).toBeNull()
  expect(el('.drawer table').textContent).toContain('0 ms')
  el('button[aria-label=复制源代码]').click()
  expect(writeText).toHaveBeenCalledWith(source)
  el('.code-title button').click()
  await nextTick()
  expect(el('.plain').textContent).toBe(source)
  el('.drawer').dispatchEvent(new Event('cancel', { cancelable: true }))
  await vi.waitFor(() => expect(el('.drawer')).toBeNull())
  expect(document.activeElement).toBe(trigger)
  expect(router.currentRoute.value.query).toEqual({ verdict: 'CE', language: 'cpp17' })
  await router.push('/submissions/' + first.id)
  await wait('.drawer[open]')
  el('[aria-label=关闭提交详情]').click()
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/submissions'))
})
it('从判定链接打开抽屉后浏览器后退，焦点回到原链接', async () => {
  const router = await mount('/submissions')
  await wait('main tbody tr')
  const verdict = el('main td:nth-child(5) a')
  verdict.focus()
  verdict.click()
  await wait('.drawer[open]')
  el('[aria-label=关闭提交详情]').focus()
  router.back()
  await vi.waitFor(() => expect(el('.drawer')).toBeNull())
  expect(document.activeElement).toBe(verdict)
})
it('详情请求中收到终态，补拉再次命中同一份旧缓存后仍能同步编译信息', async () => {
  const first = (await submissions.getSubmissions({ verdict: 'CE' })).items[0]!
  const pending = { ...first, id: 'late', verdict: 'JUDGING' as const }
  let resolve!: (row: typeof pending) => void
  const deferred = new Promise<typeof pending>((done) => {
    resolve = done
  })
  const api = vi
    .spyOn(submissions, 'getSubmissionDetail')
    .mockReturnValueOnce(deferred)
    .mockResolvedValueOnce(pending)
    .mockResolvedValue({ ...first, id: pending.id, compileMessage: 'late diagnostic' })
  const router = await mount('/submissions')
  await wait('main tbody tr')
  await router.push('/submissions/late')
  await wait('.drawer .skeleton')
  useSubmissionsStore(pinia).track({ ...first, id: pending.id })
  await nextTick()
  expect(useSubmissionsStore(pinia).tracked(pending)?.verdict).toBe('CE')
  expect(api).toHaveBeenCalledTimes(1)
  resolve(pending)
  await vi.waitFor(() => expect(el('.drawer .diagnostic')?.textContent).toBe('late diagnostic'), {
    timeout: 2500,
  })
  expect(api).toHaveBeenCalledTimes(3)
})
it('终态详情持续滞后时停止自动补拉，手动重试可以取到测试点', async () => {
  const first = (await submissions.getSubmissions({ verdict: 'AC' })).items[0]!
  const api = vi
    .spyOn(submissions, 'getSubmissionDetail')
    .mockResolvedValue({ ...first, verdict: 'JUDGING' })
  await mount('/submissions/' + first.id + '?verdict=AC')
  await wait('.drawer .result button')
  expect(api).toHaveBeenCalledTimes(4)
  api.mockResolvedValueOnce({ ...first, testCases: [{ index: 7, verdict: 'AC' }] })
  el('.drawer .result button').click()
  await wait('.drawer table')
  expect(el('.drawer table').textContent).toContain('#7')
  expect(el('.drawer .result button')).toBeNull()
  expect(api).toHaveBeenCalledTimes(5)
}, 10000)
it('补拉等待期间关闭抽屉会清理计时器', async () => {
  const first = (await submissions.getSubmissions({ verdict: 'AC' })).items[0]!
  const api = vi
    .spyOn(submissions, 'getSubmissionDetail')
    .mockResolvedValue({ ...first, verdict: 'JUDGING' })
  await mount('/submissions/' + first.id + '?verdict=AC')
  await vi.waitFor(() => expect(api).toHaveBeenCalledTimes(2))
  el('[aria-label=关闭提交详情]').click()
  await vi.waitFor(() => expect(el('.drawer')).toBeNull())
  await new Promise((resolve) => setTimeout(resolve, 600))
  expect(api).toHaveBeenCalledTimes(2)
})
it('判定改变后记录离开待判筛选，详情保持打开，关闭时取消未完成的请求', async () => {
  const router = await mount('/submissions?verdict=PENDING')
  await wait('main .empty')
  await useSubmissionsStore(pinia).send(
    { problemId: 'T1004', language: 'java17', sourceCode: 'class Main {}' },
    'CE',
  )
  await wait('main table .PENDING')
  rows()[0]!.click()
  await wait('.record')
  await vi.waitFor(() => expect(el('.record .diagnostic')?.textContent).toContain('模拟编译错误'), {
    timeout: 5000,
  })
  expect(rows()).toHaveLength(0)
  el('[aria-label=关闭提交详情]').click()
  await vi.waitFor(() => expect(el('.drawer')).toBeNull())
  expect(document.activeElement).toBe(el('main .controls input'))
  const fetch = vi.spyOn(submissions, 'getSubmissionDetail').mockReturnValue(new Promise(() => {}))
  await router.push('/submissions/S2')
  await wait('.drawer .skeleton')
  el('[aria-label=关闭提交详情]').click()
  await vi.waitFor(() => expect(fetch.mock.calls[0]?.[1]?.aborted).toBe(true))
}, 10000)
