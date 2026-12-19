import { createApp, type App as VueApp, nextTick } from 'vue'
import { createPinia, disposePinia, type Pinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { beforeEach, afterEach, it, expect, vi } from 'vitest'
import { routes } from '@/router/routes'
import * as api from '@/api/contests'
import { ApiError } from '@/api/client'
import { createSubmission, getSubmissions } from '@/api/submissions'
import { EditorView } from '@codemirror/view'
import App from '@/App.vue'
import boardStyles from '@/components/contest/board.css?raw'

declare const jsdom: { window: Window }
let app: VueApp, pinia: Pinia
const el = (selector: string) => document.querySelector<HTMLElement>('main ' + selector)!
const all = (selector: string) => [...document.querySelectorAll<HTMLElement>('main ' + selector)]
const wait = (selector: string) =>
  vi.waitFor(() => expect(el(selector)).toBeTruthy(), { timeout: 4500 })
async function mount(path: string) {
  const router = createRouter({ history: createMemoryHistory(), routes })
  await router.push(path)
  app = createApp(App).use(pinia).use(router)
  app.mount(document.body.appendChild(document.createElement('div')))
  return router
}
beforeEach(() => {
  vi.stubGlobal('localStorage', jsdom.window.localStorage)
  localStorage.clear()
  pinia = createPinia()
})
afterEach(() => {
  app?.unmount()
  disposePinia(pinia)
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
it('比赛列表按状态筛选，详情显示倒计时、比赛信息和题目入口', async () => {
  const router = await mount('/contests?status=running')
  await wait('article')
  expect(all('article')).toHaveLength(2)
  el('h2 a[href="/contests/6"]').click()
  await wait('tbody tr')
  expect(el('.clock').textContent).toContain('距离封榜')
  expect(all('tbody tr')).toHaveLength(6)
  expect(el('tbody tr').textContent).toContain('未提交')
  expect(el('tbody tr').textContent).toContain('区间和查询')
  await router.push('/contests/6?tab=info')
  await wait('dl')
  expect(el('dl').textContent).toContain('20 分钟')
  await router.push('/contests/5')
  await vi.waitFor(() => expect(el('.clock')?.textContent).toContain('距离结束'))
  await router.push('/contests/7')
  await vi.waitFor(() => expect(el('.clock')?.textContent).toContain('距离开赛'))
  expect(el('table')).toBeNull()
  await router.push('/contests/4/problem/A')
  await wait('.limits')
  expect(el('h1').textContent).toContain('区间和查询')
  expect(el('nav').textContent).toContain('赛后补题')
  await router.push('/contests/4/problem/Z')
  await vi.waitFor(() => expect(el('.summary')?.textContent).toContain('题目不存在'))
}, 10000)
it('赛前、比赛未公布及不存在的链接均不能借路由请求回放', async () => {
  const spy = vi.spyOn(api, 'getScoreboard')
  const router = await mount('/contests/7/resolver')
  await wait('.empty')
  expect(el('.empty').textContent).toContain('比赛尚未开始')
  for (const id of [6, 5, 8]) {
    await router.push('/contests/' + id + '/resolver')
    await vi.waitFor(() => expect(el('.empty')?.textContent).toContain('终榜尚未公开'))
  }
  expect(spy).not.toHaveBeenCalled()
  await router.push('/contests/404')
  await wait('[role=alert]')
  expect(el('[role=alert]').textContent).toContain('未找到')
})
it('接口拒绝回放时明确提示且不提供重试', async () => {
  vi.spyOn(api, 'getScoreboard').mockRejectedValue(new ApiError(403))
  await mount('/contests/4/resolver')
  await wait('.empty')
  expect(el('.empty').textContent).toContain('终榜尚未公开')
  expect(el('.empty button')).toBeNull()
})
it('三种视图互相独立，切换比赛终止旧请求，回放从头开始', async () => {
  const router = await mount('/contests/4/scoreboard?view=frozen')
  await wait('.board')
  expect(all('.wait')).toHaveLength(11)
  expect(el('.controls')).toBeNull()
  el('.modes a[href$="resolver"]').click()
  await wait('.controls')
  const spy = vi.spyOn(api, 'getScoreboard').mockReturnValueOnce(new Promise(() => {}))
  el('.controls .primary').click()
  expect(spy).toHaveBeenCalledTimes(1)
  await router.push('/contests/6/scoreboard')
  await vi.waitFor(() => expect(spy.mock.calls[0]?.[3]?.aborted).toBe(true))
  await wait('.board')
  expect(el('.controls')).toBeNull()
  expect(el('.modes')).toBeNull()
  await router.push('/contests/4/resolver')
  await wait('.controls')
  expect(el('progress').getAttribute('value')).toBe('0')
  await router.push('/contests/4/scoreboard')
  await wait('.board')
  expect(all('.wait')).toHaveLength(0)
  expect(all('.first-solve')).toHaveLength(6)
  expect(el('.board').textContent).not.toContain('一血')
  expect(el('.neutral').textContent).toBe('·')
})
it.each([false, true])('自动滚完后按钮和终榜同步，减少动态效果=%s', async (reduced) => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduced-motion') && reduced,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  const final = await api.getScoreboard('4', 'public', 0)
  await mount('/contests/4/resolver')
  await wait('.controls')
  vi.useFakeTimers()
  const spy = vi.spyOn(api, 'getScoreboard')
  const speed = el('[aria-label="滚榜速度"]') as HTMLSelectElement
  speed.value = '2'
  speed.dispatchEvent(new Event('change'))
  await nextTick()
  el('.controls button[aria-pressed]').click()
  // 第一次请求立即开始。普通动画按每步最长 2150ms、2 倍速预留时间。
  await vi.advanceTimersByTimeAsync(reduced ? 7500 : 11 * 1075)
  expect(spy).toHaveBeenCalledTimes(11)
  expect(el('.controls .primary').textContent).toBe('滚榜完成')
  expect(el('.controls .primary').hasAttribute('disabled')).toBe(true)
  expect(all('.board tbody tr').map((t) => t.dataset.team)).toEqual(final.rows.map((r) => r.teamId))
  expect(all('.board .wait')).toHaveLength(0)
  await vi.advanceTimersByTimeAsync(4000)
  expect(spy).toHaveBeenCalledTimes(11)
  el('.controls .text-link').click()
  await nextTick()
  expect(all('.board .wait')).toHaveLength(11)
})
it('比赛提交只计入相应比赛，普通练习不计入榜单', async () => {
  if (!Range.prototype.getClientRects)
    Object.defineProperties(Range.prototype, {
      getClientRects: { value: () => [], configurable: true },
      getBoundingClientRect: { value: () => new DOMRect(), configurable: true },
    })
  const router = await mount('/contests/6')
  await wait('tbody')
  el('tbody tr a').click()
  await wait('.heading button')
  el('.heading button').click()
  await wait('.cm-editor')
  EditorView.findFromDOM(el('.cm-content'))!.dispatch({
    changes: { from: 0, insert: 'int main(){}' },
  })
  await nextTick()
  el('.editor .primary').click()
  await wait('.editor .verdict')
  const payload = { problemId: 'T1001', language: 'cpp17' as const, sourceCode: 'demo' }
  const item = (await getSubmissions()).items[0]!
  expect(item.contestId).toBe('6')
  await createSubmission({ ...payload, problemId: 'T1002' }, 'AC')
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(item.submittedAt) + 3000)
  await router.push('/contests/6/scoreboard')
  await wait('.board')
  expect(el('tr[data-team=t6] .solved').textContent).toBe('1')
  await router.push('/contests/6')
  await wait('table[aria-label=比赛题目]')
  expect(el('tbody tr').textContent).toContain('已通过')
  clock.mockRestore()
}, 10000)
it.each([6, 10, 13, 15])('%i 题时题格与汇总都保留独立题号', async (count) => {
  const contest = await api.getContest('4')
  const tasks = Array.from({ length: count }, (_, i) => ({
    ...contest.problems[0]!,
    problemId: 'p' + i,
    slot: String.fromCharCode(65 + i),
  }))
  vi.spyOn(api, 'getContest').mockResolvedValue({
    ...contest,
    problems: tasks,
    problemCount: count,
  })
  vi.spyOn(api, 'getScoreboard').mockResolvedValue({
    contestId: '4',
    status: 'final',
    totals: tasks.map(({ problemId }) => ({ problemId, solved: 0, submissions: 0 })),
    rows: [
      {
        teamId: 't1',
        rank: 1,
        solved: 0,
        penaltyMinutes: 0,
        cells: tasks.map(({ problemId }) => ({ problemId, state: 'unattempted' })),
      },
    ],
  })
  await mount('/contests/4/scoreboard')
  await wait('.board')
  expect(el('.board').style.getPropertyValue('--columns')).toBe(String(count))
  for (const tag of ['tbody', 'tfoot'])
    expect(all('.board ' + tag + ' .slot').map((t) => t.textContent)).toEqual(
      tasks.map((t) => t.slot),
    )
  expect(boardStyles).toContain(
    'repeat(clamp(4, var(--columns, 6), var(--cap, 7)), minmax(0, 1fr))',
  )
  for (const width of [375, 550]) {
    const style = document.createElement('style')
    style.textContent = boardStyles
    document.head.append(style)
    const media = Array.from(style.sheet!.cssRules) as CSSMediaRule[]
    const declarations = media
      .filter((rule) => width <= Number(rule.conditionText.match(/(\d+)px/)?.[1]))
      .flatMap((rule) => Array.from(rule.cssRules) as CSSStyleRule[])
      .filter((rule) => el('.board tbody tr').matches(rule.selectorText))
    expect(
      declarations
        .map((r) => r.style.getPropertyValue('--cap'))
        .filter(Boolean)
        .at(-1),
    ).toBe('6')
    style.remove()
  }
})
it('手动揭晓先聚焦，再显示 AC 和新罚时，最后才改变行序和名次', async () => {
  const first = await api.getScoreboard('4', 'replay', 1)
  const second = await api.getScoreboard('4', 'replay', 2)
  const old = first.rows.find((r) => r.teamId === 't6')!
  const updated = second.rows.find((r) => r.teamId === 't6')!
  expect(updated.rank).toBeLessThan(old.rank)
  await mount('/contests/4/resolver')
  await wait('.controls')
  vi.useFakeTimers()
  const order = () => all('.board tbody tr').map((r) => r.dataset.team)
  const button = el('.controls .primary') as HTMLButtonElement
  const row = 'tr[data-team=t6] '
  button.click()
  await vi.advanceTimersByTimeAsync(1050)
  expect(order()).toEqual(first.rows.map((r) => r.teamId))
  expect(button.disabled).toBe(false)
  const request = vi.spyOn(api, 'getScoreboard')
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
  await vi.advanceTimersByTimeAsync(449)
  expect(el('.board').dataset.stage).toBe('focus')
  expect(el(row + '.current .wait').textContent).toBe('?2')
  expect(el('.panel-foot').textContent).toContain('待揭晓')
  expect(button.disabled).toBe(true)
  button.click()
  await vi.advanceTimersByTimeAsync(1)
  expect(el('.board').dataset.stage).toBe('revealed')
  expect(el(row + '.current .ac strong').textContent).toBe('+1')
  expect(el(row + '.solved').textContent).toBe(String(updated.solved))
  expect(el(row + 'td:nth-child(4)').textContent).toBe(String(updated.penaltyMinutes))
  expect(el(row + '.place').textContent).toBe(String(old.rank))
  expect(el('.panel-foot').textContent).toContain('罚时 +187 分钟')
  expect(el('progress').getAttribute('value')).toBe('1')
  expect(all('.board tfoot td')[3]?.textContent).toContain(String(second.totals[3]!.solved) + ' /')
  await vi.advanceTimersByTimeAsync(599)
  expect(order()).toEqual(first.rows.map((r) => r.teamId))
  await vi.advanceTimersByTimeAsync(1)
  expect(el('.board').dataset.stage).toBe('moving')
  expect(order()).toEqual(second.rows.map((r) => r.teamId))
  expect(el(row + '.gain').textContent).toBe('↑' + (old.rank - updated.rank))
  expect(all('.gain')).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(749)
  expect(button.disabled).toBe(true)
  await vi.advanceTimersByTimeAsync(1)
  expect(el('progress').getAttribute('value')).toBe('2')
  expect(button.disabled).toBe(false)
  expect(request).toHaveBeenCalledTimes(1)
})
it.each(['暂停', '重置', '切换视图'])('换位中%s不会触发下一次揭晓', async (action) => {
  const router = await mount('/contests/4/resolver')
  await wait('.controls')
  vi.useFakeTimers()
  const request = vi.spyOn(api, 'getScoreboard')
  el('.controls button[aria-pressed]').click()
  await vi.advanceTimersByTimeAsync(2500)
  expect(el('.board').dataset.stage).toBe('moving')
  if (action === '暂停') {
    el('.controls button[aria-pressed]').click()
    await nextTick()
    expect(el('.tools').textContent).toContain('本格后暂停')
  } else if (action === '重置') el('.controls .text-link').click()
  else await router.push('/contests/4/scoreboard')
  await vi.advanceTimersByTimeAsync(6000)
  expect(request.mock.calls.filter((c) => c[1] === 'replay')).toHaveLength(2)
  if (action === '切换视图') {
    expect(el('.controls')).toBeNull()
    expect(all('.wait')).toHaveLength(0)
  } else {
    expect(el('progress').getAttribute('value')).toBe(action === '暂停' ? '2' : '0')
    expect(el('.controls').textContent).toContain(action === '暂停' ? '已暂停' : '未开始')
    expect(all('.highlight')).toHaveLength(0)
    if (action === '重置') expect(all('.gain')).toHaveLength(0)
  }
})
it.each([false, true])('目标超出视口才跟随，减少动态效果=%s', async (reduced) => {
  await mount('/contests/4/resolver')
  await wait('.controls')
  vi.useFakeTimers()
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }))
  const cells = all('tr[data-team=t6] .task-cell')
  const scroll = vi.fn()
  for (const cell of cells)
    Object.defineProperty(cell, 'scrollIntoView', { value: scroll, configurable: true })
  vi.spyOn(el('.table-wrap'), 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 400))
  vi.spyOn(cells[2]!, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 100, 50, 40))
  vi.spyOn(cells[3]!, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(100, window.innerHeight + 10, 50, 40),
  )
  el('.controls .primary').click()
  await vi.advanceTimersByTimeAsync(1050)
  expect(scroll).not.toHaveBeenCalled()
  el('.controls .primary').click()
  await vi.advanceTimersByTimeAsync(0)
  expect(scroll).toHaveBeenCalledTimes(1)
  expect(scroll).toHaveBeenCalledWith({
    behavior: reduced ? 'instant' : 'smooth',
    block: 'center',
    inline: 'nearest',
  })
  expect(el('.board').dataset.stage).toBe(reduced ? 'settled' : 'focus')
})
