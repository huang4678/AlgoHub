import { afterEach, it, expect, vi } from 'vitest'
import { effectScope, ref } from 'vue'

const run = {
  problemId: 'P 1',
  problemTitle: '示例',
  userHandle: 'ArenaCoder',
  language: 'cpp17',
  submittedAt: '2026-12-01T00:00:00Z',
}
const problem = {
  displayId: 'T1001',
  serialNo: 1,
  title: '示例',
  source: 'local',
  rating: 800,
  difficulty: null,
  points: null,
  tags: [],
  status: 'unsolved',
  judgeMode: 'local',
  supportedLanguages: ['cpp17'],
}
const page = { total: 1, page: 1, pageSize: 20 }
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.resetModules()
})
it('比赛接口仅请求相应快照，保留取消信号和服务端拒绝回放的结果', async () => {
  vi.stubEnv('VITE_USE_MOCK', 'false')
  vi.stubEnv('VITE_API_BASE_URL', '/api')
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(
      Response.json({
        id: '4',
        name: '比赛',
        status: 'running',
        startTime: '2026-12-01T00:00:00Z',
        durationMinutes: 180,
        freezeMinutes: 30,
        wrongPenalty: 20,
        teamCount: 0,
        problemCount: 0,
        problems: [],
        teams: [],
      }),
    )
    .mockResolvedValueOnce(
      Response.json({ contestId: '4', status: 'frozen', rows: [], totals: [] }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
  vi.stubGlobal('fetch', fetcher)
  const { getContests, getContest, getScoreboard } = await import('@/api/contests')
  const ctrl = new AbortController()
  await getContests()
  await getContest('4')
  await getScoreboard('4', 'public', 3, ctrl.signal)
  await expect(getScoreboard('4', 'replay', 3)).rejects.toMatchObject({ status: 403 })
  expect(fetcher.mock.calls.map((c) => c[0])).toEqual([
    '/api/contests',
    '/api/contests/4',
    '/api/contests/4/scoreboard?mode=public',
    '/api/contests/4/scoreboard?mode=replay&step=3',
  ])
  expect(fetcher.mock.calls[2]?.[1]).toMatchObject({ signal: ctrl.signal, cache: 'no-store' })
})
it('真实接口分支使用相同数据契约，401 回退游客，收藏使用幂等写入', async () => {
  vi.stubEnv('VITE_USE_MOCK', 'false')
  vi.stubEnv('VITE_API_BASE_URL', '/judge/api/')
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(
      Response.json({
        items: [{ ...run, id: 'run', verdict: 'Accepted' }],
        total: 1,
        page: 1,
        pageSize: 20,
      }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 500 }))
  vi.stubGlobal('fetch', fetcher)
  const { getCurrentUser } = await import('@/api/users')
  const { setFavorite } = await import('@/api/favorites')
  const { getSubmissions } = await import('@/api/submissions')
  expect(await getCurrentUser()).toBeNull()
  await setFavorite('u1', 'T1001', true)
  await setFavorite('u1', 'T1001', false)
  expect(fetcher.mock.calls[1]?.[0]).toBe('/judge/api/users/me/favorites/T1001')
  expect(fetcher.mock.calls[1]?.[1].method).toBe('PUT')
  expect(fetcher.mock.calls[2]?.[1].method).toBe('DELETE')
  expect((await getSubmissions({ page: 1 })).items[0]?.verdict).toBe('AC')
  await expect(setFavorite('u1', 'T1002', true)).rejects.toMatchObject({ status: 500 })
})
it('接口查询防抖 200ms，迟到的响应不能覆盖结果，关闭时取消未完成请求', async () => {
  vi.stubEnv('VITE_USE_MOCK', 'false')
  const { useProblemSearch } = await import('@/composables/useProblemSearch')
  vi.useFakeTimers()
  const replies: Array<(r: Response) => void> = []
  const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    () => new Promise<Response>((resolve) => replies.push(resolve)),
  )
  vi.stubGlobal('fetch', fetcher)
  const scope = effectScope()
  const visible = ref(false)
  const query = ref('')
  const state = scope.run(() => useProblemSearch(visible, query))!
  try {
    visible.value = true
    query.value = 'CF'
    query.value = 'CF1548'
    await vi.advanceTimersByTimeAsync(199)
    expect(fetcher).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0]?.[0]).toContain('q=CF1548')
    query.value = 'ABC340'
    expect(fetcher.mock.calls[0]?.[1].signal?.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(200)
    replies[1]!(Response.json({ ...page, items: [{ ...problem, id: 'ABC340D' }] }))
    await vi.advanceTimersByTimeAsync(1)
    replies[0]!(Response.json({ ...page, items: [{ ...problem, id: 'CF1548B' }] }))
    await vi.advanceTimersByTimeAsync(1)
    expect(state.rows.value[0]?.id).toBe('ABC340D')
    query.value = 'ABC340D'
    const previous = state.rows.value
    expect(previous[0]?.id).toBe('ABC340D')
    expect(state.loading.value).toBe(true)
    await vi.advanceTimersByTimeAsync(199)
    expect(state.rows.value).toBe(previous)
    await vi.advanceTimersByTimeAsync(101)
    expect(state.rows.value).toBe(previous)
    replies[2]!(new Response(null, { status: 503 }))
    await vi.advanceTimersByTimeAsync(1)
    expect(state.failed.value).toBe(true)
    expect(state.rows.value).toBe(previous)
    state.reload()
    await vi.advanceTimersByTimeAsync(200)
    visible.value = false
    expect(fetcher.mock.calls[3]?.[1].signal?.aborted).toBe(true)
    expect(state.rows.value).toEqual([])
    expect(state.loading.value).toBe(false)
  } finally {
    scope.stop()
  }
})

it('题面和矩阵使用正确 API，提交仅发送正式字段，统一真实判题状态', async () => {
  vi.stubEnv('VITE_USE_MOCK', 'false')
  vi.stubEnv('VITE_API_BASE_URL', '/api')
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ ...page, total: 0, items: [], columns: ['A'] }))
    .mockResolvedValueOnce(
      Response.json({
        ...problem,
        id: 'P 1',
        timeLimitMs: 1000,
        memoryLimitMb: 256,
        statementMd: '',
        inputFormatMd: '',
        outputFormatMd: '',
        samples: [],
      }),
    )
    .mockResolvedValueOnce(Response.json({ ...run, id: '42', verdict: 'Pending' }))
    .mockResolvedValueOnce(Response.json({ ...run, id: '42', verdict: 'Judging' }))
    .mockResolvedValueOnce(
      Response.json({
        ...run,
        id: '42',
        verdict: 'Wrong Answer',
        testCases: [{ index: 1, verdict: 'Accepted' }],
      }),
    )
  vi.stubGlobal('fetch', fetcher)
  const api = await import('@/api/problems')
  const runs = await import('@/api/submissions')
  await api.getProblemRounds({ source: 'cf', group: 'Div.4', page: 2 })
  await api.getProblemDetail('P 1')
  const payload = { problemId: 'P 1', language: 'cpp17' as const, sourceCode: 'code' }
  expect((await runs.createSubmission(payload, 'TLE')).verdict).toBe('PENDING')
  expect((await runs.getSubmission('42')).verdict).toBe('JUDGING')
  const detail = await runs.getSubmissionDetail('42')
  expect(detail.verdict).toBe('WA')
  expect(detail.testCases?.[0]?.verdict).toBe('AC')
  expect(detail).not.toHaveProperty('sourceCode')
  expect(fetcher.mock.calls.map((c) => c[0])).toEqual([
    '/api/problems/rounds?source=cf&group=Div.4&page=2',
    '/api/problems/P%201/detail',
    '/api/submissions',
    '/api/submissions/42',
    '/api/submissions/42/detail',
  ])
  const options = fetcher.mock.calls[2]![1]
  expect(JSON.parse(options.body)).toEqual(payload)
  expect(options.headers.get('Idempotency-Key')).toBeTruthy()
})

it('真实接口下游客只取本地收藏对应题目，筛选先于分页且不发送 favorite 标志', async () => {
  vi.stubEnv('VITE_USE_MOCK', 'false')
  vi.stubEnv('VITE_API_BASE_URL', '/api')
  const fetcher = vi.fn(async (path: string) => {
    const id = path.split('/').pop()!
    if (id === 'gone') return new Response(null, { status: 404 })
    return Response.json({
      id,
      judgeMode: 'external',
      supportedLanguages: [],
      status: 'unsolved',
      displayId: id,
      source: 'cf',
      title: id,
      serialNo: Number(id.slice(1)),
      rating: 1800,
      points: null,
      difficulty: null,
      tags: ['贪心'],
    })
  })
  vi.stubGlobal('fetch', fetcher)
  const { guestFavorites } = await import('@/api/guestFavorites')
  const guest = guestFavorites(),
    ctrl = new AbortController()
  const ids = new Set(['P10', 'P3', 'gone', 'P5'])
  const data = await guest.read(
    ids,
    { page: 2, pageSize: 2, source: 'cf', favorite: true, sort: 'serialNo' },
    false,
    ctrl.signal,
  )
  expect(data.total).toBe(3)
  expect(data.items[0]).toMatchObject({ id: 'P10' })
  expect(fetcher.mock.calls.map((c) => c[0]).sort()).toEqual([
    '/api/problems/P10',
    '/api/problems/P3',
    '/api/problems/P5',
    '/api/problems/gone',
  ])
  ids.delete('gone')
  await guest.read(ids, { page: 1, q: 'P3', favorite: true }, false, ctrl.signal)
  expect(fetcher).toHaveBeenCalledTimes(4)
})
