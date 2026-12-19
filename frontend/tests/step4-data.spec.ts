import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import type { SubmissionItem } from '@/types/submission'
import { ratingBand } from '@/utils/rating'
import { listAppearance, completion } from '@/utils/listAppearance'
import { rankUsers } from '@/api/mock/handlers/users'
import { summarize } from '@/api/mock/handlers/lists'
import { getLists, getList, getListProblems } from '@/api/lists'
declare const jsdom: { window: Window }
beforeEach(() => {
  vi.stubGlobal('localStorage', jsdom.window.localStorage)
  localStorage.clear()
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.resetModules()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.resetModules()
})
const input = { problemId: 'T1004', language: 'cpp20' as const, sourceCode: '<a>\\n// first' }
it('重载整个 API 后恢复源码，快照独立于草稿、后续提交及列表数据', async () => {
  const api = await import('@/api/submissions')
  const first = await api.createSubmission(input, 'CE')
  expect(first.sourceSaved).toBe(true)
  localStorage.setItem('oj:draft:u1:T1004:cpp20', 'changed')
  const second = await api.createSubmission({ ...input, sourceCode: '// second' }, 'WA')
  vi.resetModules()
  const reloaded = await import('@/api/submissions')
  const now = Date.now()
  vi.spyOn(Date, 'now').mockReturnValue(now + 5000)
  const code = await reloaded.getSubmissionDetail(first.id)
  expect(code.sourceCode).toBe(input.sourceCode)
  expect(code.compileMessage).toBe('模拟编译错误')
  expect((await reloaded.getSubmissionDetail(second.id)).sourceCode).toBe('// second')
  const filtered = await reloaded.getSubmissions({
    verdict: 'CE',
    language: 'cpp20',
    q: '边界',
    pageSize: 1,
  })
  expect(filtered.total).toBe(1)
  expect(filtered.items[0]?.id).toBe(first.id)
  expect(filtered.items[0]).not.toHaveProperty('sourceCode')
  expect(
    (await reloaded.getSubmissions({ q: 't1004', verdict: 'WA', language: 'cpp20' })).total,
  ).toBe(1)
  expect(
    (await reloaded.getSubmissions({ q: '#0008', verdict: 'CE', language: 'cpp20' })).total,
  ).toBe(1)
  expect(Object.values(localStorage).join('')).not.toContain(input.sourceCode)
})
it('关闭本地保存后仅在当前会话提供源码，重载仍有提交记录', async () => {
  const api = await import('@/api/submissions')
  const first = await api.createSubmission(input, 'AC', false)
  expect(first.sourceSaved).toBe(false)
  expect((await api.getSubmissionDetail(first.id)).sourceCode).toBe(input.sourceCode)
  vi.resetModules()
  const reloaded = await import('@/api/submissions')
  expect(await reloaded.getSubmissionDetail(first.id)).not.toHaveProperty('sourceCode')
  expect((await reloaded.getSubmission(first.id)).problemId).toBe(input.problemId)
})
it('相同提交 ID 按用户隔离，重复写入不会覆盖原快照', async () => {
  const { archive } = await import('@/api/mock/archive')
  const a = archive('first', 'Alice'),
    b = archive('second', 'Bob')
  const item: SubmissionItem = {
    id: '123',
    problemId: 'T1004',
    userHandle: 'Alice',
    problemTitle: '边界上的灯',
    submittedAt: new Date().toISOString(),
    language: 'cpp17',
    verdict: 'PENDING',
  }
  await a.save({ item, result: 'AC' }, 'Alice code', true)
  expect(await b.source(item.id)).toBeUndefined()
  expect(await b.history()).toHaveLength(0)
  await b.save({ item: { ...item, userHandle: 'Bob' }, result: 'CE' }, 'Bob code', true)
  await expect(a.save({ item, result: 'WA' }, 'overwrite', true)).rejects.toBeTruthy()
  expect(await a.source(item.id)).toBe('Alice code')
  expect(await b.source(item.id)).toBe('Bob code')
})
it('旧版元数据在事务提交后迁移，未保存的代码保持缺失', async () => {
  const legacy = 'oj:mock:submissions:u1'
  const item = {
    id: 'Mold',
    problemId: 'T1002',
    problemTitle: '信号中继',
    userHandle: 'ArenaCoder',
    submittedAt: '2020-01-01T06:00:00Z',
    language: 'cpp17',
    verdict: 'PENDING',
  }
  localStorage.setItem(legacy, JSON.stringify([{ item, result: 'AC' }]))
  const api = await import('@/api/submissions')
  expect((await api.getSubmission('Mold')).verdict).toBe('AC')
  expect(localStorage.getItem(legacy)).toBeNull()
  vi.resetModules()
  const other = await import('@/api/submissions')
  expect(await other.getSubmissionDetail('Mold')).not.toHaveProperty('sourceCode')
  expect((await other.getSubmissions()).total).toBe(43)
})
it('题单分页保序，进度全局去重，空题单和不存在题单独立处理', async () => {
  expect((await getLists({ pageSize: 2, page: 2 })).items).toHaveLength(1)
  const list = await getList('1')
  const page = await getListProblems('1', { pageSize: 2, page: 2 })
  expect(page.items.map((p) => p.id)).toEqual(list.problemIds.slice(2, 4))
  const dup = summarize(
    { ...list, problemIds: ['T1001', 'T1001', 'T1002'] },
    new Map([['T1001', 'solved']]),
  )
  expect([dup.solvedCount, dup.totalCount]).toEqual([1, 2])
  expect(completion(0, 0)).toBe(0)
  expect(completion(1, 3)).toBe(33)
  await expect(getList('missing')).rejects.toMatchObject({ status: 404 })
  await expect(getListProblems('missing')).rejects.toMatchObject({ status: 404 })
})
it('多于三个题单的图标和配色不依赖出现顺序', () => {
  const ids = Array.from({ length: 100 }, (_, i) => 'list-' + i)
  const first = ids.map(listAppearance)
  expect(new Set(first.map((a) => a.icon)).size).toBeGreaterThan(3)
  expect(new Set(first.map((a) => a.color)).size).toBeGreaterThan(3)
  expect(ids.reverse().map(listAppearance).reverse()).toEqual(first)
})
it('同分按稳定 ID 排序，零分排在未定级之前', () => {
  const rows = rankUsers(
    [null, 1234, 2000, 1234, 0].map((rating, i) => ({
      rating,
      handle: String(i),
      id: 'u' + (10 - i),
    })),
  )
  expect(rows.map((r) => r.id)).toEqual(['u8', 'u7', 'u9', 'u6', 'u10'])
  expect(rows.map((r) => r.rank)).toEqual([1, 2, 2, 4, null])
})
it('Rating 分段边界覆盖未定级、零分以及高分称号', () => {
  expect(
    [null, 0, 1199, 1200, 1400, 1600, 1900, 2100, 2300, 2400, 2600, 3000].map(
      (n) => ratingBand(n).tone,
    ),
  ).toEqual([
    'unrated',
    'gray',
    'gray',
    'green',
    'teal',
    'blue',
    'violet',
    'orange',
    'orange',
    'red',
    'red',
    'red',
  ])
  expect(ratingBand(3000).title).toBe('Legendary Grandmaster')
})
it('关闭 Mock 后分页和筛选走正式 API，模拟选项不发送', async () => {
  vi.stubEnv('VITE_USE_MOCK', 'false')
  vi.stubEnv('VITE_API_BASE_URL', '/api')
  const fetcher = vi.fn().mockImplementation(async (path: string) => {
    if (path === '/api/lists/a%20b')
      return Response.json({
        id: 'a b',
        name: '样例',
        description: '',
        problemIds: [],
        totalCount: 0,
        solvedCount: 0,
      })
    if (path === '/api/submissions')
      return Response.json({
        id: '1',
        problemId: 'T1004',
        problemTitle: '示例',
        userHandle: 'Mint',
        language: 'cpp17',
        submittedAt: '2026-12-01T00:00:00Z',
        verdict: 'AC',
      })
    return Response.json({ items: [], total: 0, page: 2, pageSize: 20 })
  })
  vi.stubGlobal('fetch', fetcher)
  const lists = await import('@/api/lists')
  const api = await import('@/api/submissions')
  const users = await import('@/api/users')
  const ctrl = new AbortController()
  await lists.getList('a b', ctrl.signal)
  await lists.getListProblems('a b', { page: 2, pageSize: 20 }, ctrl.signal)
  await users.getRanking({ q: 'mint', page: 2 }, ctrl.signal)
  await api.getSubmissions({ q: 'T1004', verdict: 'WA', language: 'cpp17', page: 2 }, ctrl.signal)
  await api.createSubmission(input, 'TLE', false)
  expect(fetcher.mock.calls.map((c) => c[0])).toEqual([
    '/api/lists/a%20b',
    '/api/lists/a%20b/problems?page=2&pageSize=20',
    '/api/ranking?q=mint&page=2',
    '/api/submissions?q=T1004&verdict=WA&language=cpp17&page=2',
    '/api/submissions',
  ])
  expect(fetcher.mock.calls.slice(0, 4).every((c) => c[1].signal === ctrl.signal)).toBe(true)
  expect(JSON.parse(fetcher.mock.calls[4]![1].body)).toEqual(input)
})
