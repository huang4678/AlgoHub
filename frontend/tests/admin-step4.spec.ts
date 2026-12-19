import { approve } from './confirmFixture'
async function rollback(id: string, note: string) {
  const r = (await getDesk()).records.find((x) => x.id === id)!
  const reason = note + ' · 数据复核'
  return settleRating({
    type: 'rollback',
    id,
    reason,
    confirmation: approve('rollback', r.contestId, r.version, reason),
  })
}
import { it, expect, vi } from 'vitest'
import {
  A,
  B,
  C,
  login,
  entry,
  update,
  mutate,
  setup,
  mount,
  main,
  button,
  problem,
} from './contestFixture'
import { contestRead as read, contestWrite as write, signup } from '@/api/admin/contests'
import { getListCatalog, getListProgress, saveList } from '@/api/admin/lists'
import { getLists, getList, getListProblems } from '@/api/lists'
import {
  askQuestion,
  getContest,
  getContestProblem,
  getContests,
  getScoreboard,
} from '@/api/contests'
import { createSubmission } from '@/api/submissions'
import { getDesk, previewRating, settleRating } from '@/api/admin/ratings'
import { getCurrentUser, getProfile, getRanking, getRatingHistory } from '@/api/users'
import { teamElo } from '@/utils/teamElo'
import { freezeAt } from '@/utils/contestRuntime'
import { valid } from '@/api/validate'
import type { ListInput } from '@/types/admin-list'
const coach = 'u3',
  member = 'u1',
  rookie = 'u10'
const value: ListInput = {
  name: '集训队题单',
  description: '练习',
  problemIds: ['T1001', 'T1002'],
  lifecycle: 'published',
  visibilityScope: 'groups',
  allowedGroupIds: ['team'],
}
const group404 = { status: 404 }
const minute = 60000
it.each(['public', 'members', 'groups', 'private'] as const)(
  '题单 %s 在分页前过滤并限制直达',
  async (visibilityScope) => {
    const { id } = await saveList({ value: { ...value, visibilityScope } })
    for (const [user, visible] of [
      ['', visibilityScope === 'public'],
      [member, visibilityScope !== 'private'],
      [rookie, ['public', 'members'].includes(visibilityScope)],
      [A, true],
      [coach, true],
    ] as const) {
      login(user)
      expect((await getLists({ page: 1, pageSize: 1 })).total).toBe(visible ? 4 : 3)
      if (visible) {
        expect((await getList(id)).problemIds).toEqual(value.problemIds)
        expect((await getListProblems(id)).items).toHaveLength(2)
      } else {
        await expect(getList(id)).rejects.toMatchObject(group404)
        await expect(getListProblems(id)).rejects.toMatchObject(group404)
      }
    }
  },
)
it('题单版本、归属、隐藏题和重复题校验', async () => {
  const p = await problem()
  await expect(saveList({ value: { ...value, allowedGroupIds: [] } })).rejects.toMatchObject({
    status: 400,
  })
  await expect(saveList({ value: { ...value, problemIds: [p.id] } })).rejects.toMatchObject({
    status: 422,
  })
  await expect(
    saveList({ value: { ...value, problemIds: ['T1001', 'T1001'] } }),
  ).rejects.toMatchObject({ status: 400 })
  const { id, version } = await saveList({ value: { ...value, lifecycle: 'draft' } })
  await expect(getList(id)).rejects.toMatchObject(group404)
  login(B)
  expect((await getListCatalog()).items.some((l) => l.id === id)).toBe(false)
  await expect(saveList({ id, version, value })).rejects.toMatchObject(group404)
  login(A)
  await saveList({ id, version, value: { ...value, problemIds: ['T1002', 'T1001'] } })
  expect((await getList(id)).problemIds).toEqual(['T1002', 'T1001'])
  await expect(saveList({ id, version, value })).rejects.toMatchObject({ status: 409 })
  await saveList({ id, version: version + 1, value: { ...value, lifecycle: 'archived' } })
  await expect(getList(id)).rejects.toMatchObject(group404)
})
it('教练查看提交矩阵，助教不得读取，重复 AC 只算一题且无源码', async () => {
  const { id } = await saveList({ value: { ...value, allowedGroupIds: ['team', 'rookie'] } })
  await expect(getListProgress(id)).rejects.toMatchObject({ status: 403 })
  login(rookie)
  for (const result of ['WA', 'AC', 'AC'] as const)
    await createSubmission({ problemId: 'T1001', language: 'cpp17', sourceCode: 'secret' }, result)
  vi.setSystemTime(Date.now() + 5000)
  expect((await getList(id)).solvedCount).toBe(1)
  login(coach)
  const row = (await getListProgress(id)).rows.find((x) => x.userId === rookie)!
  expect(row.cells[0]?.filter((s) => s.verdict === 'AC')).toHaveLength(2)
  expect(JSON.stringify(row)).not.toContain('secret')
  login(B)
  expect((await getList(id)).solvedCount).toBe(0)
})
it('比赛组外不可发现，直达题目、报名、榜单、答疑、赛后补题与提交均拒绝', async () => {
  const { id, start, submit } = await setup(A, {
    visibilityScope: 'groups',
    allowedGroupIds: ['team'],
  })
  login(member)
  expect((await getContests()).some((c) => c.id === id)).toBe(true)
  await signup(id, entry('参赛队'))
  login(rookie)
  expect((await getContests()).some((c) => c.id === id)).toBe(false)
  await expect(signup(id, entry('组外队'))).rejects.toMatchObject(group404)
  for (const n of [1, 181]) {
    vi.setSystemTime(start + n * minute)
    for (const job of [
      () => getContest(id),
      () => getContestProblem(id, 'A', true),
      () => getScoreboard(id, 'public', 0),
      () => askQuestion(id, { question: 'test' }),
      submit,
    ])
      await expect(job()).rejects.toMatchObject(group404)
  }
  login(member)
  expect((await getContest(id)).participant?.canUpsolve).toBe(true)
})
it('空组、未知组、TA 设置计分和结算入口均拒绝', async () => {
  const c = await write({ type: 'create', name: '测试' })
  const { settings } = await read('settings', c.id)
  for (const ids of [[], ['missing']])
    await expect(
      update(c, {
        type: 'settings',
        settings: { ...settings, visibilityScope: 'groups', allowedGroupIds: ids },
      }),
    ).rejects.toMatchObject({ status: 400 })
  await expect(
    update(c, { type: 'settings', settings: { ...settings, rated: true } }),
  ).rejects.toMatchObject({ status: 403 })
  await expect(getDesk()).rejects.toMatchObject({ status: 403 })
  await expect(previewRating(c.id)).rejects.toMatchObject({ status: 403 })
  await expect(settleRating({ type: 'rollback', id: '1', reason: 'test' })).rejects.toMatchObject({
    status: 403,
  })
  const page = await mount('/admin/rating')
  try {
    expect(page.router.currentRoute.value.path).toBe('/forbidden')
    await page.router.push('/admin/contests/' + c.id + '/edit')
    await vi.waitFor(() => expect(main()?.textContent).toContain('计入 Rating'))
    expect(main().querySelector('[href^="/admin/rating"]')).toBeNull()
    expect(
      [...main().querySelectorAll('label')]
        .find((l) => l.textContent?.includes('计入 Rating'))
        ?.querySelector('input')?.disabled,
    ).toBe(true)
  } finally {
    page.close()
  }
})
it('私复仅同队可见，广播不含队名与原始问题，报名管理员不可处理', async () => {
  const { id, start, c } = await setup()
  await update(c, { type: 'grant', userId: B, permissions: ['manage_registration'] })
  login(member)
  await signup(id, entry('队内', false, ['Echo']))
  login(rookie)
  await signup(id, entry('外队'))
  vi.setSystemTime(start + minute)
  login(member)
  await askQuestion(id, { slot: 'A', question: '仅原问题' })
  login(B)
  await expect(read('clarifications', id)).rejects.toMatchObject({ status: 403 })
  expect((await read('info', id)).pendingQuestions).toBeUndefined()
  login(A)
  const q = (await read('clarifications', id))[0]!
  expect((await read('info', id)).pendingQuestions).toBe(1)
  await mutate(id, { type: 'answer', questionId: q.id, answer: '仅私复' })
  await expect(mutate(id, { type: 'closeQuestion', questionId: q.id })).rejects.toMatchObject({
    status: 409,
  })
  login(C)
  expect((await getContest(id)).replies?.[0]?.answer).toBe('仅私复')
  await askQuestion(id, { question: '包含思路的提问' })
  login(A)
  const q2 = (await read('clarifications', id))[0]!
  await mutate(id, {
    type: 'answer',
    questionId: q2.id,
    answer: '统一答复',
    publicQuestion: '整理后',
  })
  login(rookie)
  const detail = await getContest(id)
  expect(valid.contest(detail)).toBe(true)
  expect(detail.replies).toHaveLength(1)
  expect(detail.replies?.[0]).toMatchObject({ question: '整理后', answer: '统一答复' })
  expect(JSON.stringify(detail.replies)).not.toMatch(/仅私复|队内|teamId|包含思路|answeredBy/)
})
it('手动封榜精确到毫秒，封榜后延时不泄露，提前解封后保留赛后回放', async () => {
  const { id, start, submit } = await setup()
  login(member)
  await signup(id, entry('队伍'))
  const at = start + 61 * minute + 325
  vi.setSystemTime(at)
  login(A)
  await mutate(id, { type: 'freeze' })
  login(member)
  await submit()
  vi.setSystemTime(at + 4000)
  login(A)
  await mutate(id, { type: 'extend', minutes: 30 })
  expect(freezeAt(await getContest(id))).toBe(at)
  expect((await getScoreboard(id, 'public', 0)).rows[0]?.cells[0]?.state).toBe('hidden')
  await mutate(id, { type: 'unfreeze' })
  vi.setSystemTime(start + 200 * minute)
  expect((await getContest(id)).boardStatus).toBe('live')
  expect((await getScoreboard(id, 'public', 0)).rows[0]?.solved).toBe(1)
  vi.setSystemTime(start + 211 * minute)
  expect((await getScoreboard(id, 'replay', 0)).replay?.total).toBe(1)
  await expect(mutate(id, { type: 'extend', minutes: 30 })).rejects.toMatchObject({ status: 409 })
})
it('自动封榜前延时顺延，生效后再次延时保持原边界，编辑与封榜分权', async () => {
  const { id, start, c } = await setup()
  await update(c, { type: 'grant', userId: B, permissions: ['edit'] })
  vi.setSystemTime(start + 10 * minute)
  login(B)
  await expect(mutate(id, { type: 'freeze' })).rejects.toMatchObject({ status: 403 })
  await mutate(id, { type: 'extend', minutes: 10 })
  const at = start + 160 * minute
  expect(freezeAt(await getContest(id))).toBe(at)
  vi.setSystemTime(at)
  await mutate(id, { type: 'extend', minutes: 15 })
  expect(freezeAt(await getContest(id))).toBe(at)
  expect((await getContest(id)).boardStatus).toBe('frozen')
})
it('多人 Elo 初始分、同队同分差、同名次、打星排除', () => {
  const team = (id: string, rank: number, starred = false) => ({
    name: id,
    teamId: id,
    rank,
    starred,
    members: [{ handle: id, userId: id, before: null }],
  })
  const a = team('a', 1)
  a.members.push(...team('d', 1).members)
  const rows = teamElo([a, team('b', 2), team('c', 0, true)])
  expect(rows.map((x) => x.delta)).toEqual([16, -16, 0])
  expect(rows[0]?.members.map((m) => m.after)).toEqual([1516, 1516])
  expect(rows[2]?.members[0]?.after).toBeNull()
  expect(teamElo([a, team('b', 1)]).map((x) => x.delta)).toEqual([0, 0])
  expect(() => teamElo([a, team('b', 0, true)])).toThrow()
})
async function final(name: string) {
  const { id, start, submit } = await setup(coach, { rated: true, freezeMinutes: 0 })
  login(member)
  await signup(id, entry(name))
  login(rookie)
  await signup(id, entry('预备'))
  login(B)
  await signup(id, entry('旁听', true))
  vi.setSystemTime(start + minute)
  await submit()
  login(member)
  vi.setSystemTime(start + 2 * minute)
  await submit()
  login(coach)
  vi.setSystemTime(start + 181 * minute)
  return id
}
it('试算无副作用，提交防重复，打星不改分，排名、历史和整场回滚同步', async () => {
  const id = await final('一队')
  const old = await getProfile('ArenaCoder')
  const result = await previewRating(id)
  expect(await getProfile('ArenaCoder')).toEqual(old)
  const cmd = {
    type: 'publish',
    contestId: id,
    token: result.token,
    confirmation: approve('publish', id, result.version),
  } as const
  const outcomes = await Promise.allSettled([settleRating(cmd), settleRating(cmd)])
  expect(outcomes.filter((x) => x.status === 'fulfilled')).toHaveLength(1)
  const record = (await getDesk()).records[0]!
  const me = (await getProfile('ArenaCoder')).rating!
  expect(me).toBeGreaterThan(old.rating!)
  expect((await getProfile('Rook')).rating).toBe(1694)
  expect((await getRanking({ q: 'ArenaCoder' })).items[0]?.rating).toBe(me)
  expect((await getRatingHistory('ArenaCoder')).at(-1)?.ratingAfter).toBe(me)
  await expect(settleRating(cmd)).rejects.toMatchObject({ status: 409 })
  await rollback(record.id, '核对')
  expect(await getProfile('ArenaCoder')).toEqual(old)
  expect(await getRatingHistory('ArenaCoder')).toHaveLength(9)
  await expect(settleRating(cmd)).rejects.toMatchObject({ status: 409 })
})
it('试算后更改版本强制重算，回滚只能逆序执行', async () => {
  const id = await final('第一场')
  const before = await previewRating(id)
  await mutate(id, { type: 'announce', text: '核对中' })
  await expect(
    settleRating({
      type: 'publish',
      contestId: id,
      token: before.token,
      confirmation: approve('publish', id, before.version),
    }),
  ).rejects.toMatchObject({ status: 409 })
  for (const key of [id, await final('第二场')]) {
    const result = await previewRating(key)
    await settleRating({
      type: 'publish',
      contestId: key,
      token: result.token,
      confirmation: approve('publish', key, result.version),
    })
  }
  const [first, second] = (await getDesk()).records
  await expect(rollback(first!.id, '越序')).rejects.toMatchObject({ status: 409 })
  await rollback(second!.id, '第二场回滚')
  await rollback(first!.id, '第一场回滚')
  expect((await getProfile('ArenaCoder')).rating).toBe(1738)
})
async function publishRookWin() {
  const { id, start, submit } = await setup(coach, { rated: true, freezeMinutes: 0 })
  login(member)
  await signup(id, entry('一队'))
  login(B)
  await signup(id, entry('二队'))
  vi.setSystemTime(start + minute)
  await submit()
  login(coach)
  vi.setSystemTime(start + 181 * minute)
  const preview = await previewRating(id)
  const desk = await settleRating({
    type: 'publish',
    contestId: id,
    token: preview.token,
    confirmation: approve('publish', id, preview.version),
  })
  const record = desk.records.find((r) => r.contestId === id)!
  const player = record.teams.flatMap((t) => t.members).find((m) => m.userId === member)!
  expect(player.after).toBeLessThan(player.before!)
  return { id: record.id, ...player }
}
it('连续两场结算沿用上场终分，当前会话和题单进度随发布与回滚同步', async () => {
  const list = await saveList({ value })
  async function checkRating(expected: number | null) {
    login(member)
    expect(await getCurrentUser()).toMatchObject({ id: member, rating: expected })
    login(coach)
    const { rows } = await getListProgress(list.id)
    expect(rows.find((r) => r.userId === member)?.rating).toBe(expected)
  }
  const first = await publishRookWin()
  await checkRating(first.after)
  const second = await publishRookWin()
  expect(second.before).toBe(first.after)
  await checkRating(second.after)
  await rollback(second.id, '复核第二场')
  await checkRating(first.after)
  await rollback(first.id, '复核第一场')
  await checkRating(first.before)
})
it('另一标签页发布或回滚后，已打开的进度矩阵按最新积分重排', async () => {
  await publishRookWin()
  const page = await mount('/admin/lists')
  const order = () =>
    [...main().querySelectorAll('tbody th')]
      .map((el) => el.textContent)
      .filter((name) => name === 'ArenaCoder' || name === 'Rook')
  const changed = () =>
    window.dispatchEvent(new StorageEvent('storage', { key: 'oj:mock:ratings:v1' }))
  try {
    await button('完成进度')
    await vi.waitFor(() => expect(order()).toHaveLength(2))
    const sort = main().querySelector<HTMLSelectElement>('select[aria-label="排序"]')!
    sort.value = 'rating'
    sort.dispatchEvent(new Event('change'))
    await vi.waitFor(() => expect(order()).toEqual(['ArenaCoder', 'Rook']))
    const second = await publishRookWin()
    changed()
    await vi.waitFor(() => expect(order()).toEqual(['Rook', 'ArenaCoder']))
    await rollback(second.id, '复核')
    changed()
    await vi.waitFor(() => expect(order()).toEqual(['ArenaCoder', 'Rook']))
  } finally {
    page.close()
  }
})
it('缺少正式队伍和仍有评测时不能结算', async () => {
  const { id, start, submit } = await setup(coach, { rated: true, freezeMinutes: 0 })
  await expect(previewRating(id)).rejects.toMatchObject({ status: 409 })
  login(member)
  await signup(id, entry('唯一队'))
  vi.setSystemTime(start + 180 * minute - 1)
  await submit()
  login(coach)
  vi.setSystemTime(start + 180 * minute)
  await expect(previewRating(id)).rejects.toMatchObject({ status: 409 })
  vi.setSystemTime(start + 181 * minute)
  await expect(previewRating(id)).rejects.toMatchObject({ status: 422 })
})
it('教练可从后台查看全队进度并点开提交记录', async () => {
  login(coach)
  const page = await mount('/admin/lists')
  try {
    await button('完成进度')
    await vi.waitFor(() => expect(main().querySelector('tbody button')).toBeTruthy())
    main().querySelector<HTMLButtonElement>('tbody button')!.click()
    await vi.waitFor(() => expect(main().textContent).toContain('关闭'))
  } finally {
    page.close()
  }
})
