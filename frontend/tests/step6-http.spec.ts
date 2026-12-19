// @vitest-environment node
/// <reference types="node" />
import { createServer } from 'node:http'
import { afterEach, it, expect, vi } from 'vitest'
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.resetModules()
})
const user = {
  id: 'u1',
  handle: 'ArenaCoder',
  rating: 1738,
  role: 'member',
  status: 'active',
  groupIds: ['team'],
}
it('通过 HTTP 注册、恢复会话、同一批 401 只刷新一次，比赛提交重试沿用幂等键，轮询到终态并退出', async () => {
  let refreshes = 0,
    polls = 0
  const keys: string[] = [],
    bodies: string[] = []
  const server = createServer(async (req, res) => {
    const path = req.url!
    let body = ''
    for await (const chunk of req) body += chunk
    const respond = (value: unknown, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(value))
    }
    if (path === '/api/auth/register') return respond({ user, accessToken: 'old' })
    if (path === '/api/auth/refresh') {
      refreshes++
      await new Promise((r) => setTimeout(r, 10))
      return respond({ user, accessToken: 'new' })
    }
    if (path === '/api/auth/logout') {
      res.writeHead(204)
      res.end()
      return
    }
    if (path === '/api/submissions') {
      keys.push(String(req.headers['idempotency-key']))
      bodies.push(body)
    }
    if (req.headers.authorization !== 'Bearer new') return respond({}, 401)
    if (path === '/api/users/me') return respond(user)
    if (path === '/api/contests/5/scoreboard?mode=replay&step=1') return respond({}, 403)
    if (path.startsWith('/api/submissions'))
      return respond({
        id: 'R1',
        problemId: 'T1001',
        problemTitle: '求和',
        userHandle: user.handle,
        language: 'cpp17',
        submittedAt: '2026-12-01T00:00:00Z',
        contestId: '6',
        verdict: ['Pending', 'Judging', 'Accepted'][polls++],
      })
    return respond({}, 404)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw Error()
    vi.stubEnv('VITE_USE_MOCK', 'false')
    vi.stubEnv('VITE_API_BASE_URL', 'http://127.0.0.1:' + address.port + '/api')
    const { setSession } = await import('@/api/client')
    const { authenticate, signOut, resume } = await import('@/api/auth')
    const { getCurrentUser } = await import('@/api/users')
    const { getScoreboard } = await import('@/api/contests')
    const { createSubmission, getSubmission } = await import('@/api/submissions')
    const result = await authenticate({ handle: 'ArenaCoder', password: 'fake-only' }, true, false)
    setSession(result.accessToken, user.id)
    const [item, me] = await Promise.all([
      createSubmission({
        problemId: 'T1001',
        language: 'cpp17',
        contestId: '6',
        sourceCode: 'example',
      }),
      getCurrentUser(),
    ])
    expect(me).toEqual(user)
    expect(item.verdict).toBe('PENDING')
    expect(keys).toHaveLength(2)
    expect(keys[0]).toMatch(/^[a-f0-9-]{36}$/)
    expect(keys[1]).toBe(keys[0])
    expect(bodies[0]).toBe(bodies[1])
    expect(JSON.parse(bodies[0]!)).toMatchObject({ contestId: '6' })
    expect((await getSubmission(item.id)).verdict).toBe('JUDGING')
    expect((await getSubmission(item.id)).verdict).toBe('AC')
    await expect(getScoreboard('5', 'replay', 1)).rejects.toMatchObject({ status: 403 })
    expect(refreshes).toBe(1)
    setSession()
    expect(await resume()).toEqual(user)
    await signOut()
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
it('刷新失败、刷新后再次 401 均清理会话，登录失败不递归', async () => {
  vi.stubEnv('VITE_USE_MOCK', 'false')
  const { setSession, onExpired } = await import('@/api/client')
  const { getCurrentUser } = await import('@/api/users')
  const { authenticate } = await import('@/api/auth')
  const expired = vi.fn()
  onExpired(expired)
  const fetcher = vi.fn().mockImplementation(async () => new Response(null, { status: 401 }))
  vi.stubGlobal('fetch', fetcher)
  setSession('old')
  expect(await getCurrentUser()).toBeNull()
  expect(fetcher).toHaveBeenCalledTimes(2)
  expect(expired).toHaveBeenCalledTimes(1)
  setSession('another')
  fetcher
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ user, accessToken: 'new' }))
  expect(await getCurrentUser()).toBeNull()
  expect(fetcher).toHaveBeenCalledTimes(5)
  expect(expired).toHaveBeenCalledTimes(2)
  await expect(
    authenticate({ handle: 'unknown', password: 'bad' }, false, false),
  ).rejects.toMatchObject({ status: 401 })
  expect(fetcher).toHaveBeenCalledTimes(6)
})
it('拒绝非法用户、链接、日期、判题结果', async () => {
  const { valid } = await import('@/api/validate')
  expect(valid.user({ ...user, rating: '1738' })).toBe(false)
  expect(valid.user({ ...user, avatarUrl: 'javascript:alert(1)' })).toBe(false)
  expect(valid.user({ ...user, avatarUrl: '//elsewhere' })).toBe(false)
  expect(valid.user({ ...user, avatarUrl: '/img/test.png' })).toBe(true)
  expect(
    valid.ratings([
      {
        contestId: '1',
        date: '2026-02-29',
        name: '模拟',
        rank: 2,
        rated: true,
        ratingBefore: 0,
        ratingAfter: 123,
      },
    ]),
  ).toBe(false)
  expect(
    valid.run({
      id: 'r',
      problemId: 'p',
      problemTitle: '示例',
      userHandle: 'a',
      language: 'cpp17',
      submittedAt: '2026-01-01T10:00:00Z',
      verdict: 'unexpected',
    }),
  ).toBe(false)
})
