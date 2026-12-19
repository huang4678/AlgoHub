import { beforeEach, afterEach, vi, expect, it } from 'vitest'
import { createApp, nextTick, effectScope, type App as VueApp } from 'vue'
import { createPinia, disposePinia, type Pinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { EditorView } from '@codemirror/view'
import { undo } from '@codemirror/commands'
import { routes } from '@/router/routes'
import { draftKey, useDraft } from '@/utils/draft'
import { useThemeStore } from '@/stores/theme'
import { useSubmissionsStore } from '@/stores/submissions'
import {
  getSubmission,
  getSubmissions,
  getSubmissionDetail,
  createSubmission,
} from '@/api/submissions'
import { getProblem } from '@/api/problems'
import * as problemsApi from '@/api/problems'
import * as usersApi from '@/api/users'
import * as runsApi from '@/api/submissions'
import { getLists } from '@/api/lists'
import App from '@/App.vue'

declare const jsdom: { window: Window }
let app: VueApp | undefined
let pinia: Pinia
const el = <T extends HTMLElement = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!
const wait = (selector: string) =>
  vi.waitFor(() => expect(el(selector)).toBeTruthy(), { timeout: 5000 })
beforeEach(() => {
  pinia = createPinia()
  vi.stubGlobal('localStorage', jsdom.window.localStorage)
  localStorage.clear()
  document.documentElement.dataset.theme = 'dark'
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
  const router = createRouter({ history: createMemoryHistory(), routes })
  await router.push(path)
  app = createApp(App).use(pinia).use(router)
  app.mount(document.body.appendChild(document.createElement('div')))
  return router
}
it('直达链接和系列切换、矩阵返回、列表分页、防抖、越界回退', async () => {
  const router = await mount('/problems/cf?group=Div.4&view=matrix')
  await wait('.bank-scroll')
  expect(el('.groups [aria-pressed=true]').textContent).toBe('Div. 4')
  expect(document.querySelectorAll('main tbody tr')).toHaveLength(2)
  await router.push('/problems/cf?group=Div.1&view=matrix')
  await wait('[data-slot=D] .caption')
  expect(document.querySelectorAll('[data-slot=D] .variants a')).toHaveLength(2)
  el('.bank-scroll').scrollLeft = 123
  el('[data-slot=D] a').click()
  await wait('.origin a')
  router.back()
  await vi.waitFor(() => expect(el('.bank-scroll')?.scrollLeft).toBe(123))
  await router.push('/problems/atc?group=AGC&view=matrix')
  await vi.waitFor(() => expect(el('.groups [aria-pressed=true]')?.textContent).toBe('AGC'))
  expect(el('[data-slot=G]')).toBeNull()
  await router.push('/problems?page=2')
  await wait('.pager')
  expect(el('tbody .number').textContent).toBe('#0021')
  const input = el<HTMLInputElement>('main input[type=search]')
  input.value = 'T1004'
  input.dispatchEvent(new Event('input'))
  await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({ q: 'T1004' }))
  expect(el('tbody .name').textContent).toContain('边界上的灯')
  input.value = 'T1001'
  input.dispatchEvent(new Event('input'))
  el('.controls > .text-link').click()
  await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({}))
  expect(input.value).toBe('')
  await router.push('/problems?page=888')
  await vi.waitFor(() => expect(router.currentRoute.value.query.page).toBe('6'))
})
it('题面中的输入与输出独立复制，失败有可关闭的提示', async () => {
  const write = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true })
  await mount('/problem/T1001')
  await wait('.statement .katex')
  const button = el('[aria-label="复制样例输入 1"]')
  button.click()
  await vi.waitFor(() => expect(button.textContent).toContain('已复制'))
  expect(write).toHaveBeenCalledWith('5 2\n1 4 -2 3 5\n1 3\n2 5')
  write.mockRejectedValueOnce(Error('denied'))
  el('[aria-label="复制样例输出 1"]').click()
  await vi.waitFor(() => expect(document.body.textContent).toContain('复制失败'))
  expect(write).toHaveBeenCalledWith('3\n10')
})
it('CodeMirror 切主题保持光标，切语言不串撤销，切题落盘，提交可追踪', async () => {
  // jsdom 无浏览器排版引擎，补齐 CodeMirror 测量时所需的 Range 接口。
  if (!Range.prototype.getClientRects)
    Object.defineProperties(Range.prototype, {
      getClientRects: { value: () => [], configurable: true },
      getBoundingClientRect: { value: () => new DOMRect(), configurable: true },
    })
  const router = await mount('/problem/T1002')
  await wait('.heading button')
  el('.heading button').click()
  await wait('.cm-editor')
  const editor = () => EditorView.findFromDOM(el('.cm-content'))!
  const first = editor()
  const code = 'int main(){}'
  first.dispatch({ changes: { from: 0, insert: code }, selection: { anchor: 3 } })
  const theme = useThemeStore(pinia)
  expect(first.state.facet(EditorView.darkTheme)).toBe(true)
  theme.toggle()
  await nextTick()
  expect(editor()).toBe(first)
  expect(first.state.facet(EditorView.darkTheme)).toBe(false)
  expect(first.state.selection.main.head).toBe(3)
  async function change(language: string) {
    const select = el<HTMLSelectElement>('select[aria-label=编程语言]')
    select.value = language
    select.dispatchEvent(new Event('change'))
    await nextTick()
  }
  const simulation = el<HTMLSelectElement>('[aria-label="模拟结果"]')
  simulation.value = 'TLE'
  simulation.dispatchEvent(new Event('change'))
  const clear = el<HTMLInputElement>('.editor input[type=checkbox]')
  clear.click()
  await change('cpp20')
  expect(el('[aria-label="模拟结果"]')).toBe(simulation)
  expect(simulation.value).toBe('TLE')
  expect(el('.editor input[type=checkbox]')).toBe(clear)
  expect(clear.checked).toBe(true)
  expect(editor().state.doc.toString()).toBe('')
  editor().dispatch({ changes: { from: 0, insert: '// cpp20' } })
  await change('python3')
  expect(localStorage.getItem('oj:draft:u1:T1002:cpp20')).toBe('// cpp20')
  expect(localStorage.getItem('oj:draft:u1:T1002:cpp17')).toBe(code)
  expect(editor().state.doc.toString()).toBe('')
  expect(undo(editor())).toBe(false)
  editor().dispatch({ changes: { from: 0, insert: 'print(1)' } })
  await change('cpp17')
  expect(editor().state.doc.toString()).toBe(code)
  await router.push('/problem/T1004')
  await wait('.heading button')
  el('.heading button').click()
  await wait('.cm-editor')
  expect(editor().state.doc.toString()).toBe('')
  const submit = el<HTMLButtonElement>('.editor .primary')
  expect(submit.disabled).toBe(true)
  editor().dispatch({ changes: { from: 0, insert: '// simulated' } })
  await nextTick()
  submit.click()
  submit.click()
  await wait('.editor .verdict')
  expect((await getSubmissions()).total).toBe(43)
  const details = vi.spyOn(runsApi, 'getSubmissionDetail')
  el('.editor .verdict a').click()
  await wait('.record .cm-content')
  expect(el('.record .cm-content').textContent).toBe('// simulated')
  expect(el('.record .cm-content').getAttribute('contenteditable')).toBe('false')
  expect(localStorage.getItem('oj:draft:u1:T1004:cpp17')).toBe('// simulated')
  await vi.waitFor(() => expect(el('td .verdict')?.textContent).toBe('AC'), { timeout: 4000 })
  expect((await getProblem('T1004')).status).toBe('solved')
  expect(details).toHaveBeenCalledTimes(2)
}, 12000)
it('草稿防抖、离页、禁用缓存和用户隔离', () => {
  vi.useFakeTimers()
  const key = draftKey('u1', 'p:1', 'cpp20')
  expect(key).not.toBe(draftKey('u1:p', '1', 'cpp20'))
  const scope = effectScope()
  const draft = scope.run(() => useDraft(key))!
  draft.code.value = 'x'
  vi.advanceTimersByTime(499)
  expect(localStorage.getItem(key)).toBeNull()
  vi.advanceTimersByTime(1)
  expect(localStorage.getItem(key)).toBe('x')
  draft.code.value = 'y'
  window.dispatchEvent(new Event('pagehide'))
  expect(localStorage.getItem(key)).toBe('y')
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  draft.toggleCache()
  draft.code.value = 'hidden'
  scope.stop()
  expect(localStorage.getItem(key)).toBeNull()
})
it.each(['AC', 'WA', 'TLE', 'CE'] as const)(
  '模拟 %s 保持记录和题单进度一致，不泄漏源码',
  async (result) => {
    vi.useFakeTimers()
    const progress = async () =>
      (await getLists()).items.find((p) => p.problemIds.includes('T1004'))!.solvedCount
    const original = await progress()
    const run = await createSubmission(
      { problemId: 'T1004', language: 'cpp17', sourceCode: '<secret>' },
      result,
    )
    expect(run.verdict).toBe('PENDING')
    expect(Object.values(localStorage).join('')).not.toContain('<secret>')
    vi.advanceTimersByTime(900)
    expect((await getSubmission(run.id)).verdict).toBe('JUDGING')
    expect(await progress()).toBe(original)
    vi.advanceTimersByTime(2000)
    expect((await getSubmissionDetail(run.id)).verdict).toBe(result)
    expect(await progress()).toBe(original + Number(result === 'AC'))
    expect((await getSubmissions()).items[0]).not.toHaveProperty('sourceCode')
  },
)
it('空代码不能提交，写入失败后可重试', async () => {
  const store = useSubmissionsStore(pinia)
  const data = { problemId: 'T1002', language: 'cpp17' as const, sourceCode: ' ' }
  expect(await store.send(data, 'WA')).toBe(false)
  const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw Error('quota')
  })
  data.sourceCode = 'keep'
  await expect(store.send(data, 'WA')).rejects.toThrow()
  expect(store.sending.size).toBe(0)
  storage.mockRestore()
  expect(await store.send(data, 'WA')).toBe(true)
})

it('重新打开页面恢复未结束的模拟提交，结束后不再轮询', async () => {
  vi.useFakeTimers()
  const run = await createSubmission(
    { problemId: 'T1002', language: 'java17', sourceCode: 'class Main{}' },
    'AC',
  )
  const { useAuthStore } = await import('@/stores/auth')
  const auth = useAuthStore(pinia)
  await auth.load()
  const store = useSubmissionsStore(pinia)
  await vi.advanceTimersByTimeAsync(0)
  expect(store.latest.T1002?.id).toBe(run.id)
  expect(store.latest.T1002?.verdict).toBe('PENDING')
  await vi.advanceTimersByTimeAsync(1200)
  expect(store.latest.T1002?.verdict).toBe('JUDGING')
  await vi.advanceTimersByTimeAsync(2000)
  expect(store.latest.T1002?.verdict).toBe('AC')
  expect(vi.getTimerCount()).toBe(0)
})
it('本地存储满时，离开再回来可以恢复本次会话的草稿', () => {
  const key = draftKey('offline', 'p', 'java17')
  const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw Error('quota')
  })
  const first = effectScope()
  const draft = first.run(() => useDraft(key))!
  draft.code.value = 'keep'
  first.stop()
  expect(draft.status.value).toBe('仅本次会话保存')
  storage.mockRestore()
  const second = effectScope()
  expect(second.run(() => useDraft(key))!.code.value).toBe('keep')
  second.stop()
})

it('只重试正文，保留摘要节点并忽略过期响应', async () => {
  const summary = vi.spyOn(problemsApi, 'getProblem')
  const detail = vi
    .spyOn(problemsApi, 'getProblemDetail')
    .mockRejectedValueOnce(new Error('network'))
  const router = await mount('/problem/T1001')
  await wait('.summary .empty button')
  const title = el('.summary h1')
  expect(title.textContent).toBe('区间和查询')
  el('.summary .empty button').click()
  await wait('.statement')
  expect(el('.summary h1')).toBe(title)
  expect(summary).toHaveBeenCalledTimes(1)
  expect(detail).toHaveBeenCalledTimes(2)
  const old = await problemsApi.getProblemDetail('T1002')
  let resolve!: (data: typeof old) => void
  detail.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done
      }),
  )
  await router.push('/problem/T1002')
  await vi.waitFor(() => expect(resolve).toBeTypeOf('function'))
  await router.push('/problem/T1003')
  await wait('.statement')
  resolve(old)
  await nextTick()
  await nextTick()
  expect(el('.summary h1').textContent).toBe('失落的坐标')
})
it('访客收藏跨页、反选回退、组合筛选及账号隔离', async () => {
  vi.spyOn(usersApi, 'getCurrentUser').mockResolvedValue(null)
  const ids = (await problemsApi.getProblems({ pageSize: 21 })).items.map((p) => p.id)
  localStorage.setItem('arena-favorites:guest', JSON.stringify([...ids, 'deleted']))
  localStorage.setItem('arena-favorites:user:u1', JSON.stringify(['T1001']))
  const router = await mount('/problems?favorite=1&page=2')
  await wait('main .name')
  expect(el('.number').textContent).toBe('#0021')
  el('main .favorite').click()
  await vi.waitFor(() => expect(router.currentRoute.value.query.page).toBeUndefined())
  expect(document.querySelectorAll('main tbody tr')).toHaveLength(20)
  expect(JSON.parse(localStorage.getItem('arena-favorites:user:u1')!)).toEqual(['T1001'])
  await router.push('/problems/cf?favorite=1&group=Div.4&view=matrix&q=CF1791A')
  await wait('main [data-slot=A] a')
  expect(document.querySelectorAll('main tbody td a')).toHaveLength(1)
  expect(el('main [data-slot=G]')).toBeTruthy()
})
it('分库与总库来源同步裁剪条件，清理无效查询', async () => {
  const router = await mount('/problems/cf?view=list&sort=points&level=lowPts&order=desc')
  await wait('main tbody')
  expect(router.currentRoute.value.query).toEqual({ view: 'list' })
  function options(label: string) {
    return Array.from(el<HTMLSelectElement>('main [aria-label="' + label + '"]').options).map(
      (o) => o.value,
    )
  }
  expect(options('难度')).toEqual(['', 'base', 'high', 'none'])
  expect(options('排序')).toEqual(['', 'serialNo', 'rating'])
  await router.push('/problems/atc?view=list')
  expect(options('难度')).toContain('points')
  expect(options('排序')).not.toContain('rating')
  await router.push('/problems/luogu')
  expect(el('main [aria-label=难度]')).toBeNull()
  expect(options('排序')).toEqual(['', 'serialNo'])
  await router.push('/problems?source=local&level=high&sort=rating')
  const source = el<HTMLSelectElement>('main [aria-label=来源]')
  source.value = 'atc'
  source.dispatchEvent(new Event('change'))
  await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({ source: 'atc' }))
})
it('AtCoder 切换到 CF 和直达 CF 矩阵都不会向接口传入配分条件', async () => {
  const list = vi.spyOn(problemsApi, 'getProblems')
  const rounds = vi.spyOn(problemsApi, 'getProblemRounds')
  const router = await mount('/problems?source=atc&level=lowPts&sort=points&order=desc')
  await wait('main tbody')
  expect(list.mock.lastCall?.[0]).toMatchObject({ source: 'atc', level: 'lowPts', sort: 'points' })
  const source = el<HTMLSelectElement>('main [aria-label=来源]')
  source.value = 'cf'
  source.dispatchEvent(new Event('change'))
  await vi.waitFor(() => expect(list.mock.lastCall?.[0]?.source).toBe('cf'))
  expect(router.currentRoute.value.query).toEqual({ source: 'cf' })
  expect(el<HTMLSelectElement>('main [aria-label=难度]').value).toBe('')
  await router.push('/problems/cf?level=lowPts')
  await wait('main [data-slot=A] a')
  expect(router.currentRoute.value.query).toEqual({ view: 'matrix' })
  expect(rounds).toHaveBeenCalled()
  for (const [q] of [...list.mock.calls, ...rounds.mock.calls]) {
    if (q?.source === 'cf')
      expect([q.level, q.sort, q.order]).toEqual([undefined, undefined, undefined])
  }
})
it('洛谷隐藏难度选择器时也丢弃直达链接中的暂无难度', async () => {
  const list = vi.spyOn(problemsApi, 'getProblems')
  const router = await mount('/problems/luogu?level=none&sort=serialNo&order=desc')
  await wait('main tbody')
  expect(el('main [aria-label=难度]')).toBeNull()
  expect(router.currentRoute.value.query).toEqual({ sort: 'serialNo', order: 'desc' })
  expect(list.mock.lastCall?.[0]?.level).toBeUndefined()
})
it('无源码的历史提交提供明确提示', async () => {
  await mount('/submissions/S1')
  await wait('main .record .sub')
  expect(el('.record').textContent).toContain('源代码')
  expect(el('.record .viewer')).toBeNull()
})
it('页面仅对未被跟踪的待判记录启动补充刷新，离开后注销', async () => {
  vi.useFakeTimers()
  const runs = useSubmissionsStore(pinia)
  const item = await createSubmission({ problemId: 'T1002', sourceCode: 'x', language: 'cpp17' })
  // 先处理 jsdom 在写入 localStorage 时排到下一轮的事件。
  await vi.advanceTimersByTimeAsync(0)
  expect(vi.getTimerCount()).toBe(0)
  const other = { ...item, id: 'untracked' }
  const ctrl = new AbortController()
  const refresh = vi.fn()
  runs.observePage([item], refresh, ctrl.signal)
  expect(vi.getTimerCount()).toBe(1)
  runs.track(item)
  await nextTick()
  expect(vi.getTimerCount()).toBe(1)
  runs.observePage([other], refresh, ctrl.signal)
  expect(vi.getTimerCount()).toBe(2)
  ctrl.abort()
  expect(vi.getTimerCount()).toBe(1)
  await vi.advanceTimersByTimeAsync(3000)
  expect(vi.getTimerCount()).toBe(0)
  expect(refresh).not.toHaveBeenCalled()
  const next = new AbortController()
  runs.observePage([other], refresh, next.signal)
  await vi.advanceTimersByTimeAsync(1600)
  expect(refresh).toHaveBeenCalledTimes(1)
  next.abort()
})
