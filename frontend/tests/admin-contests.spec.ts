import { it, expect, vi } from 'vitest'
import * as api from '@/api/admin/contests'
import { contestRead as read, contestWrite as write, signup, setUsage } from '@/api/admin/contests'
import { adminRead, adminWrite } from '@/api/admin/problems'
import { getContest, getContestProblem, getScoreboard, getContests } from '@/api/contests'
import { getProblem } from '@/api/problems'
import { valid } from '@/api/validate'
import { contestPermissions } from '@/types/permission'
import {
  A,
  B,
  C,
  login,
  edit,
  update,
  mutate,
  statement,
  entry,
  problem,
  item,
  setup,
  mount,
  main,
  button,
} from './contestFixture'
it('三人三赛矩阵 · 编排、题面、数据、计分和赛后补题相互独立', async () => {
  const one = await setup(A)
  await edit(one.p, { type: 'grant', userId: B, permissions: ['edit_statement', 'manage_data'] })
  const two = await setup(B)
  await update(two.c, { type: 'grant', userId: A, permissions: ['manage_registration'] })
  const three = await setup(C)
  await update(three.c, { type: 'grant', userId: B, permissions: ['manage_registration'] })
  const grant = await edit(three.p, { type: 'grant', userId: A, permissions: ['view'] })
  login(A)
  await adminRead('statement', { id: three.p.id })
  login(C)
  await edit(grant, { type: 'grant', userId: A, permissions: [] })
  const cases = [
    [one, A, true, true, false],
    [one, B, false, true, false],
    [one, C, false, false, true],
    [two, A, false, false, true],
    [two, B, true, true, false],
    [two, C, false, false, true],
    [three, A, false, false, false],
    [three, B, false, false, true],
    [three, C, true, true, false],
  ] as const
  for (const [{ id, p }, user, canEdit, canSee, official] of cases) {
    login(user)
    expect(
      await read('problems', id).then(
        () => true,
        (e) => e.status !== 403,
      ),
    ).toBe(canEdit)
    expect(
      await adminRead('statement', { id: p.id }).then(
        () => true,
        (e) => e.status !== 403,
      ),
    ).toBe(canSee)
    if (canSee) {
      const [t] = await adminRead('tests', { id: p.id })
      expect((await adminRead('file', { id: p.id, testId: t!.id })).output).toBe('2')
    } else
      await expect(adminRead('file', { id: p.id, testId: 'x' })).rejects.toMatchObject({
        status: 403,
      })
    const detail = await getContest(id)
    expect(detail.participant).toMatchObject({
      official,
      unofficial: true,
      canRead: false,
      canUpsolve: false,
    })
    expect(JSON.stringify(detail)).not.toContain(p.id)
    await expect(getContestProblem(id, 'A', true)).rejects.toMatchObject({ status: 403 })
    if (!official) await expect(signup(id, entry(user))).rejects.toMatchObject({ status: 422 })
    await signup(id, entry(user, !official))
  }
  vi.setSystemTime(three.start + 181 * 60000)
  for (const [{ id }, user] of cases) {
    login(user)
    expect((await getContest(id)).participant?.canUpsolve).toBe(true)
    expect((await getContestProblem(id, 'A', true)).statementMd).toBe('保密原文')
  }
  login(C)
  expect(
    (await adminRead('exposures', { id: three.p.id })).filter((x) => x.userId === A),
  ).toHaveLength(1)
})
it('报名管理员深链接只请求 info / registration，审核后仍能正式参赛', async () => {
  const { c, id, p } = await setup(B, { requireApproval: true })
  await update(c, { type: 'grant', userId: A, permissions: ['manage_registration'] })
  login(C)
  await signup(id, entry('新队'))
  login(A)
  for (const k of [
    'staff',
    'audit',
    'problems',
    'settings',
    'runs',
    'board',
    'announcements',
  ] as const)
    await expect(read(k, id)).rejects.toMatchObject({ status: 403 })
  await expect(mutate(id, { type: 'announce', text: 'x' })).rejects.toMatchObject({ status: 403 })
  const spy = vi.spyOn(api, 'contestRead')
  const page = await mount('/admin/contests/' + id + '/edit?tab=problems')
  try {
    await button('通过')
    await vi.waitFor(() => expect(main().textContent).toContain('已通过'))
    expect(main().textContent).not.toContain('题目编排')
    expect(new Set(spy.mock.calls.map((c) => c[0]))).toEqual(new Set(['info', 'registration']))
    expect((await getContest(id)).participant?.official).toBe(true)
    await page.router.push('/contests/' + id)
    await button('队伍报名')
    await button('提交报名')
    await vi.waitFor(() => expect(main().textContent).toContain('待审核'))
    const own = (await read('registration', id)).find((t) => t.captainId === A)!
    await expect(
      mutate(id, { type: 'review', teamId: own.id, status: 'approved', starred: false }),
    ).rejects.toMatchObject({ status: 403 })
  } finally {
    page.close()
  }
  login(B)
  expect((await adminRead('exposures', { id: p.id })).some((e) => e.userId === A)).toBe(false)
})
it('候选集、独立用题授权、伪造版本、撤销、重复题和过期写入', async () => {
  const p = await problem()
  login(B)
  let c = await write({ type: 'create', name: '防泄题' })
  const pool = async () => (await read('problems', c.id)).pool.find((x) => x.problemId === p.id)
  expect(await pool()).toBeUndefined()
  await expect(update(c, { type: 'problems', items: [item(p)] })).rejects.toMatchObject({
    status: 403,
  })
  login(A)
  const g = await edit(p, { type: 'grant', userId: B, permissions: ['manage_data'] })
  login(B)
  expect(await pool()).toBeUndefined()
  login(A)
  await edit(g, { type: 'grant', userId: B, permissions: ['view'] })
  login(B)
  expect((await pool())?.authorized).toBe(false)
  await expect(setUsage(p.id, c.id, true)).rejects.toMatchObject({ status: 403 })
  login(A)
  await setUsage(p.id, c.id, true)
  await expect(read('info', c.id)).rejects.toMatchObject({ status: 403 })
  login(B)
  await expect(update(c, { type: 'publish' })).rejects.toMatchObject({ status: 409 })
  c = await read('info', c.id)
  expect((await pool())?.authorized).toBe(true)
  await expect(
    update(c, { type: 'problems', items: [{ ...item(p), visibility: 'public' }] }),
  ).rejects.toMatchObject({ status: 403 })
  await expect(update(c, { type: 'problems', items: [item(p), item(p)] })).rejects.toMatchObject({
    status: 400,
  })
  c = await update(c, { type: 'problems', items: [item(p)] })
  await update(c, { type: 'publish' })
  login(A)
  await setUsage(p.id, c.id, false)
  await expect(getContest(c.id)).rejects.toMatchObject({ status: 404 })
  login(B)
  await expect(mutate(c.id, { type: 'publish' })).rejects.toMatchObject({ status: 422 })
})
it('一人冲突全队打星，打星先过不抢一血，赛后补题不入榜，隐藏题不会出现在公共题库', async () => {
  const { id, p, start, submit } = await setup(A, { showStarsInReplay: false })
  await expect(getProblem(p.id)).rejects.toMatchObject({ status: 404 })
  login(B)
  await expect(signup(id, entry('混队', false, ['NorthWind']))).rejects.toMatchObject({
    status: 422,
  })
  await signup(id, entry('混队', true, ['NorthWind']))
  login(C)
  await signup(id, entry('普通队'))
  login('u3')
  const star = (await read('registration', id)).find((t) => t.starred)!
  await expect(
    mutate(id, { type: 'review', teamId: star.id, starred: false, status: 'approved' }),
  ).rejects.toMatchObject({ status: 422 })
  login(A)
  await edit(p, { type: 'statement', value: { ...statement, statementMd: '新版本' } })
  vi.setSystemTime(start + 60000)
  login(B)
  expect((await getContestProblem(id, 'A', true)).statementMd).toBe(statement.statementMd)
  await submit()
  vi.setSystemTime(start + 120000)
  login(C)
  const run = await submit()
  vi.setSystemTime(start + 130000)
  login('u1')
  await expect(submit()).rejects.toMatchObject({ status: 403 })
  const board = await getScoreboard(id, 'public', 0)
  expect(valid.board(board)).toBe(true)
  expect(valid.contest(await getContest(id))).toBe(true)
  expect(JSON.stringify(board)).not.toContain(p.id)
  expect(board.rows[0]).toMatchObject({ starred: true, rank: 0, cells: [{ firstToSolve: false }] })
  expect(board.rows[1]).toMatchObject({ rank: 1, cells: [{ firstToSolve: true }] })
  expect(board.totals[0]).toMatchObject({ solved: 1, submissions: 1 })
  login(A)
  await mutate(id, { type: 'rejudge', runId: run.id })
  expect((await read('runs', id)).find((x) => x.id === run.id)?.verdict).toBe('JUDGING')
  vi.setSystemTime(start + 181 * 60000)
  await expect(getScoreboard(id, 'replay', 0)).rejects.toMatchObject({ status: 403 })
  await mutate(id, { type: 'resolve' })
  await mutate(id, { type: 'release' })
  expect((await getScoreboard(id, 'replay', 0)).rows).toHaveLength(1)
  expect((await submit()).upsolve).toBe(true)
  expect(await read('runs', id)).toHaveLength(2)
})
it('分组、账号、重复报名、禁用打星与禁用补题', async () => {
  const { id, start } = await setup(A, {
    allowedGroupIds: ['team'],
    allowUnofficial: false,
    allowUpsolve: false,
  })
  for (const user of [A, 'u4', 'u5', 'u6']) {
    login(user)
    expect((await getContest(id)).participant?.canRegister).toBe(false)
    await expect(signup(id, entry('违规队'))).rejects.toThrow()
  }
  login(B)
  await signup(id, entry('合法队'))
  await expect(signup(id, entry('第二队'))).rejects.toMatchObject({ status: 409 })
  login(C)
  await expect(signup(id, entry('重复队', false, ['Rook']))).rejects.toMatchObject({ status: 409 })
  vi.setSystemTime(start + 181 * 60000)
  await expect(getContestProblem(id, 'A', true)).rejects.toMatchObject({ status: 403 })
})
it.each(contestPermissions)('仅授权 %s 的资格及撤权判定', async (perm) => {
  const { id, c } = await setup()
  const g = await update(c, { type: 'grant', userId: B, permissions: [perm] })
  login(B)
  const allowed = perm === 'manage_registration'
  expect((await getContest(id)).participant?.official).toBe(allowed)
  await expect(
    mutate(id, { type: 'grant', userId: C, permissions: ['edit'] }),
  ).rejects.toMatchObject({ status: 403 })
  login(A)
  await update(g, { type: 'grant', userId: B, permissions: [] })
  login(B)
  expect((await getContest(id)).participant?.official).toBe(allowed)
  await expect(read('info', id)).rejects.toMatchObject({ status: 403 })
  expect((await getContests()).some((x) => x.id === id)).toBe(true)
})

it('隐藏题撤权后，已选位置仅保留占位符，不能反查题号或版本', async () => {
  const { p, c, id } = await setup()
  await update(c, { type: 'grant', userId: B, permissions: ['manage_problems'] })
  const shared = await edit(p, { type: 'grant', userId: B, permissions: ['view'] })
  login(B)
  expect((await read('problems', id)).selected[0]?.title).toBe(p.title)
  login(A)
  await edit(shared, { type: 'grant', userId: B, permissions: [] })
  login(B)
  const { pool, selected } = await read('problems', id)
  expect(pool.some((x) => x.problemId === p.id)).toBe(false)
  expect(selected).toMatchObject([{ canView: false, title: '受限题目', problemId: 'locked-0' }])
  expect(JSON.stringify(selected)).not.toContain(p.id)
})
it('报名通过后接触数据再撤权，赛中整队自动打星，正式榜与回放隔离', async () => {
  const { id, p, start, submit } = await setup()
  login(C)
  await signup(id, entry('合作队', false, ['Rook']))
  login(A)
  const g = await edit(p, { type: 'grant', userId: B, permissions: ['manage_data'] })
  login(B)
  const [t] = await adminRead('tests', { id: p.id })
  await adminRead('file', { id: p.id, testId: t!.id, download: true })
  login(A)
  await edit(g, { type: 'grant', userId: B, permissions: [] })
  login(C)
  expect((await getContest(id)).participant?.mode).toBe('unofficial')
  vi.setSystemTime(start + 161 * 60000)
  await submit()
  vi.setSystemTime(start + 162 * 60000)
  const board = await getScoreboard(id, 'public', 0)
  expect(board.rows[0]).toMatchObject({ starred: true, rank: 0, cells: [{ state: 'hidden' }] })
  expect(board.totals[0]?.submissions).toBe(0)
  login('u3')
  expect((await getContest(id)).participant?.official).toBe(true)
  await read('runs', id)
  expect((await getContest(id)).participant?.official).toBe(false)
})
it('未验题禁止发布；撤回、取消与归档后公共入口关闭', async () => {
  const c = await write({ type: 'create', name: '发布检查' })
  const p = await adminWrite({ type: 'create', title: '未验题' })
  const draft = await update(c, { type: 'problems', items: [item(p)] })
  await expect(update(draft, { type: 'publish' })).rejects.toMatchObject({ status: 422 })
  const { id } = await setup()
  await mutate(id, { type: 'withdraw' })
  await expect(getContest(id)).rejects.toMatchObject({ status: 404 })
  await mutate(id, { type: 'publish' })
  await mutate(id, { type: 'cancel' })
  await mutate(id, { type: 'archive' })
  await expect(getContest(id)).rejects.toMatchObject({ status: 404 })
  await expect(mutate(id, { type: 'announce', text: 'x' })).rejects.toMatchObject({ status: 403 })
})
it.each([A, B, C])(
  '%s 在三场比赛中的编辑、题目、数据、报名和补题页面',
  async (user) => {
    const one = await setup(A)
    await edit(one.p, { type: 'grant', userId: B, permissions: ['edit_statement', 'manage_data'] })
    const two = await setup(B)
    await update(two.c, { type: 'grant', userId: A, permissions: ['manage_registration'] })
    const three = await setup(C)
    await update(three.c, { type: 'grant', userId: B, permissions: ['manage_registration'] })
    const grant = await edit(three.p, { type: 'grant', userId: A, permissions: ['view'] })
    login(A)
    await adminRead('statement', { id: three.p.id })
    login(C)
    await edit(grant, { type: 'grant', userId: A, permissions: [] })
    login(user)
    const all = [one, two, three]
    const page = await mount('/admin/contests')
    const visible = async (s: string) =>
      vi.waitFor(() => expect(main()?.textContent).toContain(s), { timeout: 3500 })
    const forbidden = async () =>
      vi.waitFor(() => expect(page.router.currentRoute.value.path).toBe('/forbidden'))
    try {
      await visible('校队训练')
      for (const [i, { id, p }] of all.entries()) {
        const mine = user === [A, B, C][i]
        const reg = (i === 1 && user === A) || (i === 2 && user === B)
        await page.router.push('/admin/contests/' + id + '/edit')
        if (mine) {
          await button('题目编排')
          await visible(p.title)
        } else if (reg) {
          await visible('报名与队伍审核')
          expect(main().textContent).not.toContain('题目编排')
        } else await forbidden()
        await page.router.push('/admin/problems/' + p.id + '/edit')
        if (mine || (i === 0 && user === B)) {
          await button('题面')
          await visible('保密原文')
          await button('测试数据')
          await visible('预览')
        } else await forbidden()
        await page.router.push('/contests/' + id)
        const can = [user === C, user !== B, user === B][i]
        await visible(can ? '可正式参赛' : '仅可打星')
        await button('队伍报名')
        await vi.waitFor(() =>
          expect(
            main().querySelector<HTMLInputElement>('.participation input[type=checkbox]')?.disabled,
          ).toBe(!can),
        )
      }
      vi.setSystemTime(three.start + 181 * 60000)
      for (const { id } of all) {
        await page.router.push('/contests/' + id + '/problem/A')
        await visible('赛后补题')
        await visible(statement.statementMd)
      }
    } finally {
      page.close()
    }
  },
  20000,
)
