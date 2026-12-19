// @vitest-environment node
/// <reference types="node" />
import { createServer } from 'node:http'
import { expect, it, vi, afterEach, beforeEach } from 'vitest'
import { approve } from './confirmFixture'
const operator = {
  id: 'u4',
  handle: 'Koi',
  role: 'admin',
  groupIds: ['staff'],
  status: 'active',
  rating: 1500,
}
const period = { from: '2026-11-01', to: '2026-11-30' }
const seen: { url: string; key?: string; body: string }[] = []
let answer: (url: string, auth?: string) => [number, unknown]
let server: ReturnType<typeof createServer>
beforeEach(async () => {
  seen.length = 0
  server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const url = req.url!
    seen.push({ url, key: req.headers['idempotency-key']?.toString(), body })
    const [status, payload] = answer(url, req.headers.authorization)
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(payload))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw Error('no port')
  vi.stubEnv('VITE_USE_MOCK', 'false')
  vi.stubEnv('VITE_API_BASE_URL', 'http://127.0.0.1:' + addr.port + '/api')
})
afterEach(() => {
  server.closeAllConnections()
  server.close()
  vi.unstubAllEnvs()
  vi.resetModules()
})
it('管理请求并发 401 只刷新一次，重试沿用幂等键和请求体', async () => {
  answer = (url, auth) => {
    if (url === '/api/auth/refresh') return [200, { user: operator, accessToken: 'fresh' }]
    if (auth !== 'Bearer fresh') return [401, {}]
    if (url === '/api/admin/users') return [200, [{ ...operator, version: 1 }]]
    if (url === '/api/admin/control') return [200, true]
    return [404, null]
  }
  const { setSession, loadMock } = await import('@/api/client')
  expect(loadMock).toBeNull()
  setSession('old', operator.id)
  const { control, getAccounts } = await import('@/api/admin/control')
  const confirmation = approve('disable', 'Tester', 2)
  const [ok, list] = await Promise.all([
    control({ type: 'disable', id: 'u1', confirmation }),
    getAccounts(),
  ])
  expect(ok).toBe(true)
  expect(list[0]?.handle).toBe('Koi')
  expect(seen.filter((x) => x.url === '/api/auth/refresh')).toHaveLength(1)
  const attempts = seen.filter((x) => x.url === '/api/admin/control')
  expect(attempts).toHaveLength(2)
  expect(attempts[0]?.key).toBe(confirmation.requestId)
  expect(attempts[1]).toEqual(attempts[0])
})
it('403 不刷新，409 区分最后管理员与版本冲突', async () => {
  const { control, getNodes, message } = await import('@/api/admin/control')
  const { setSession } = await import('@/api/client')
  setSession('valid', operator.id)
  answer = () => [403, { code: 'PERMISSION_DENIED' }]
  await expect(getNodes()).rejects.toMatchObject({ status: 403, code: 'PERMISSION_DENIED' })
  for (const code of ['LAST_ADMIN_PROTECTED', 'VERSION_CONFLICT']) {
    answer = () => [409, { code }]
    const error = await control({
      type: 'suspend',
      id: 'u4',
      confirmation: approve('suspend', 'Koi', 3),
    }).catch((e) => e)
    expect(error).toMatchObject({ status: 409, code })
    expect(message(error)).toContain(code === 'LAST_ADMIN_PROTECTED' ? '超级管理员' : '刷新')
  }
  expect(seen).toHaveLength(3)
})
it('连续 401 终止会话，不会无限刷新', async () => {
  const { setSession, onExpired } = await import('@/api/client')
  const expire = vi.fn()
  onExpired(expire)
  setSession('old', operator.id)
  answer = (url) =>
    url === '/api/auth/refresh' ? [200, { user: operator, accessToken: 'fresh' }] : [401, {}]
  await expect((await import('@/api/admin/team')).getGroups()).rejects.toMatchObject({
    status: 401,
  })
  expect(expire).toHaveBeenCalledTimes(1)
  expect(seen).toHaveLength(3)
})
it('分组、激活与考核 HTTP 成功响应及语义校验', async () => {
  const { getGroups, saveGroup, importUsers, getAssessment } = await import('@/api/admin/team')
  const group = {
    id: 'g',
    name: '蓝队',
    color: '#0000ee',
    archived: false,
    createdAt: '2026-01-01T00:00:00Z',
    version: 1,
    memberCount: 1,
    references: 0,
  }
  answer = () => [200, [group]]
  expect(await getGroups()).toEqual([group])
  answer = () => [200, true]
  expect(await saveGroup({ type: 'save', value: { name: '蓝队', color: group.color } })).toBe(true)
  answer = () => [200, [{ handle: 'newbie', code: 'invite-test' }]]
  await importUsers([{ handle: 'newbie', groupIds: ['g'] }], approve('importUsers', '1', 1))
  answer = () => [200, { ...period, rows: [] }]
  expect((await getAssessment(period)).rows).toEqual([])
  expect(seen.map((r) => r.url)).toEqual([
    '/api/admin/groups',
    '/api/admin/groups',
    '/api/admin/users/import',
    '/api/admin/training?from=2026-11-01&to=2026-11-30',
  ])
  answer = () => [
    200,
    {
      ...period,
      rows: [
        {
          userId: 'u',
          handle: 'Tester',
          groupIds: [],
          rating: null,
          week: 0,
          month: 0,
          solved: 0,
          upsolved: 2,
          missing: 1,
          expected: 1,
          active: 0,
          attended: 0,
          last: null,
        },
      ],
    },
  ]
  await expect(getAssessment(period)).rejects.toThrow('考核数据异常')
})
it('全部管理接口拒绝错误返回，写请求携带幂等键，取消后不发请求', async () => {
  const [p, c, l, r, m, a, g] = await Promise.all([
    import('@/api/admin/problems'),
    import('@/api/admin/contests'),
    import('@/api/admin/lists'),
    import('@/api/admin/ratings'),
    import('@/api/admin/submissions'),
    import('@/api/admin/control'),
    import('@/api/admin/team'),
  ])
  const reads: ((s?: AbortSignal) => Promise<unknown>)[] = [
    ...(
      [
        'overview',
        'list',
        'external',
        'info',
        'statement',
        'tests',
        'file',
        'collaborators',
        'exposures',
        'versions',
        'solution',
      ] as const
    ).map((k) => (s?: AbortSignal) => p.adminRead(k, {}, s)),
    ...(
      [
        'list',
        'info',
        'settings',
        'problems',
        'registration',
        'runs',
        'board',
        'announcements',
        'clarifications',
        'staff',
        'audit',
        'usage',
      ] as const
    ).map((k) => (s?: AbortSignal) => c.contestRead(k, 'c1', s)),
    l.getListCatalog,
    (s) => l.getListProgress('l1', s),
    r.getDesk,
    (s) => r.previewRating('c1', s),
    (s) => m.entries({}, s),
    (s) => m.getEntry('s1', s),
    m.getJobs,
    (s) => m.getSelection({}, s),
    (s) => m.compare('s1', 's2', s),
    a.getAccounts,
    a.getConfig,
    a.getNodes,
    (s) => a.getLogs({ actor: '', action: '', from: '', to: '', page: 1 }, s),
    g.getGroups,
    (s) => g.getAssessment(period, s),
  ]
  const writes: typeof reads = [
    (s) => p.adminWrite({ type: 'create', title: 'test' }, s),
    (s) => c.contestWrite({ type: 'create', name: 'competition' }, s),
    (s) => c.setUsage('p', 'c', true, s),
    (s) =>
      l.saveList(
        {
          value: {
            name: 'test',
            description: '',
            lifecycle: 'draft',
            problemIds: [],
            visibilityScope: 'public',
            allowedGroupIds: [],
          },
        },
        s,
      ),
    (s) => r.settleRating({ type: 'publish', contestId: 'c', token: 'x' }, s),
    (s) => m.moderate({ type: 'single', id: 's' }, s),
    (s) => a.control({ type: 'disable', id: 'u', confirmation: approve('disable', 'U', 1) }, s),
    (s) => g.saveGroup({ type: 'save', value: { name: '组', color: '#123456' } }, s),
    (s) => g.importUsers([{ handle: 'User', groupIds: [] }], approve('importUsers', '1', 1), s),
  ]
  answer = () => [200, { invalid: true }]
  for (const call of [...reads, ...writes]) {
    await expect(call(AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
    await expect(call()).rejects.toThrow('接口数据格式异常')
  }
  expect(seen).toHaveLength(reads.length + writes.length)
  for (const req of seen) expect(req.url.startsWith('/api/admin/')).toBe(true)
  for (const req of seen.slice(reads.length)) expect(req.key).toBeTruthy()
})
it('调用方取消与切换身份均终止在途请求', async () => {
  const { getGroups } = await import('@/api/admin/team')
  const { cancelAdminRequests } = await import('@/api/client')
  const original = globalThis.fetch
  const controller = new AbortController()
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
    (_url, opts) =>
      new Promise((_resolve, reject) => {
        opts?.signal?.addEventListener('abort', () => reject(opts.signal?.reason))
      }),
  )
  try {
    const one = getGroups(controller.signal),
      two = getGroups()
    controller.abort()
    await expect(one).rejects.toMatchObject({ name: 'AbortError' })
    cancelAdminRequests()
    await expect(two).rejects.toMatchObject({ name: 'AbortError' })
  } finally {
    fetchSpy.mockRestore()
  }
  expect(globalThis.fetch).toBe(original)
})
