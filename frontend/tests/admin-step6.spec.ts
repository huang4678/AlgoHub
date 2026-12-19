import { it, expect, vi } from 'vitest'
import { login, A, setup, entry, mount, main, button } from './contestFixture'
import { approve } from './confirmFixture'
import { getAccounts, control } from '@/api/admin/control'
import { saveGroup, getGroups, importUsers, getAssessment } from '@/api/admin/team'
import { getListCatalog, saveList } from '@/api/admin/lists'
import { getList } from '@/api/lists'
import { getContest } from '@/api/contests'
import { signup, contestRead, contestWrite } from '@/api/admin/contests'
import { getCurrentUser, getRanking, getProfile } from '@/api/users'
import { createSubmission } from '@/api/submissions'
import { getEntry, moderate } from '@/api/admin/submissions'
import { authenticate, demoLogin } from '@/api/mock/identity'
import { logs } from '@/api/mock/repositories/audit'
import { csvText, parseCsv, previewImport } from '@/utils/teamCsv'
import { chinaDay, priorDay, percent } from '@/utils/assessment'
import type { Account } from '@/types/control'
const coach = 'u3',
  admin = 'u4',
  member = 'u1'
const account = async (id: string) => (await getAccounts()).find((p) => p.id === id)!
const period = () => ({ from: priorDay(chinaDay(), 29), to: chinaDay() })
const row = async (id = member) =>
  (await getAssessment(period())).rows.find((r) => r.userId === id)!
const memberOf = (p: Account, groupIds: string[]) =>
  control({
    type: 'membership',
    id: p.id,
    groupIds,
    confirmation: approve('membership', p.handle, p.version),
  })
it('新申请审核通过，驳回需恢复后再审核', async () => {
  login(admin)
  await control({
    type: 'settings',
    value: {
      registration: true,
      maintenance: false,
      review: true,
      remote: true,
      interval: 0,
      version: 1,
    },
    confirmation: approve('settings', 'SYSTEM', 1),
  })
  const credentials = { handle: 'Rookie_1', password: 'not-real-123' }
  const u = await authenticate(credentials, true)
  expect(u.status).toBe('pending')
  await expect(
    createSubmission({ problemId: 'T1001', language: 'cpp17', sourceCode: 'x' }),
  ).rejects.toMatchObject({ status: 403 })
  login(coach)
  await control({ type: 'reject', id: u.id, confirmation: approve('reject', u.handle, 1) })
  expect(await account(u.id)).toMatchObject({ status: 'disabled', reviewResult: 'rejected' })
  await expect(authenticate(credentials, false)).rejects.toMatchObject({ status: 403 })
  await control({ type: 'restore', id: u.id, confirmation: approve('restore', u.handle, 2) })
  expect((await account(u.id)).status).toBe('pending')
  await control({ type: 'approve', id: u.id, confirmation: approve('approve', u.handle, 3) })
  expect((await authenticate(credentials, false)).status).toBe('active')
  expect(
    (await createSubmission({ problemId: 'T1001', language: 'cpp17', sourceCode: 'x' })).id,
  ).toBeTruthy()
})
it('暂停拦截提交与报名，到期自动恢复，禁用恢复保留暂停状态', async () => {
  const { id } = await setup(coach)
  const end = new Date(Date.now() + 60000).toISOString()
  await control({
    type: 'suspend',
    id: member,
    until: end,
    confirmation: approve('suspend', 'ArenaCoder', 1),
  })
  login(member)
  await expect(
    createSubmission({ problemId: 'T1001', language: 'cpp17', sourceCode: 'x' }),
  ).rejects.toMatchObject({ status: 403 })
  await expect(signup(id, entry('红队'))).rejects.toBeTruthy()
  login(coach)
  for (const [type, v] of [
    ['disable', 2],
    ['restore', 3],
  ] as const)
    await control({ type, id: member, confirmation: approve(type, 'ArenaCoder', v) })
  expect(demoLogin(member).status).toBe('suspended')
  vi.setSystemTime(Date.parse(end))
  expect((await getCurrentUser())?.status).toBe('active')
})
it('教练不能修改上级或同级分组，最后一名可用管理员不能被暂停，双管理员禁止自降级', async () => {
  login(coach)
  for (const id of [admin, coach])
    await expect(memberOf(await account(id), [])).rejects.toMatchObject({ status: 403 })
  login(admin)
  await expect(
    control({ type: 'suspend', id: admin, confirmation: approve('suspend', 'Koi', 1) }),
  ).rejects.toMatchObject({ status: 409, code: 'LAST_ADMIN_PROTECTED' })
  await control({
    type: 'role',
    role: 'admin',
    id: member,
    confirmation: approve('role', 'ArenaCoder', 1),
  })
  await expect(
    control({ type: 'role', role: 'member', id: admin, confirmation: approve('role', 'Koi', 1) }),
  ).rejects.toMatchObject({ status: 403 })
  await control({ type: 'suspend', id: member, confirmation: approve('suspend', 'ArenaCoder', 2) })
  await expect(
    control({ type: 'disable', id: admin, confirmation: approve('disable', 'Koi', 1) }),
  ).rejects.toMatchObject({ status: 409, code: 'LAST_ADMIN_PROTECTED' })
})
it('新组同步到题单与比赛，成员移出后直达不可见，有引用无法归档', async () => {
  login(coach)
  await saveGroup({ type: 'save', value: { name: '蓝组', color: '#103052' } })
  const g = (await getGroups()).find((g) => g.name === '蓝组')!
  expect((await getListCatalog()).groups.some((x) => x.id === g.id)).toBe(true)
  const c = await contestWrite({ type: 'create', name: '蓝组专场' })
  expect((await contestRead('settings', c.id)).groups.some((x) => x.id === g.id)).toBe(true)
  const scope = { visibilityScope: 'groups' as const, allowedGroupIds: [g.id] }
  const { id } = await setup(coach, scope)
  const l = await saveList({
    value: {
      ...scope,
      lifecycle: 'published',
      description: '',
      name: '蓝组题单',
      problemIds: ['T1001'],
    },
  })
  const old = await account(member)
  await memberOf(old, ['team', g.id])
  await expect(memberOf(old, [])).rejects.toMatchObject({ status: 409 })
  login(member)
  expect((await getList(l.id)).id).toBe(l.id)
  expect((await getContest(id)).id).toBe(id)
  login(coach)
  await memberOf(await account(member), ['team'])
  await expect(
    saveGroup({
      type: 'archive',
      id: g.id,
      version: g.version,
      confirmation: approve('archiveGroup', g.name, g.version),
    }),
  ).rejects.toMatchObject({ code: 'GROUP_IN_USE' })
  login(member)
  await expect(getList(l.id)).rejects.toMatchObject({ status: 404 })
  await expect(getContest(id)).rejects.toMatchObject({ status: 404 })
})
it('分组版本冲突、归档与恢复', async () => {
  login(coach)
  const g = (await getGroups()).find((x) => x.id === 'icpc')!
  await saveGroup({
    type: 'archive',
    id: g.id,
    version: g.version,
    confirmation: approve('archiveGroup', g.name, g.version),
  })
  expect((await getListCatalog()).groups.some((x) => x.id === g.id)).toBe(false)
  await expect(saveGroup({ type: 'restore', id: g.id, version: 1 })).rejects.toMatchObject({
    status: 409,
    code: 'VERSION_CONFLICT',
  })
  await saveGroup({ type: 'restore', id: g.id, version: 2 })
  expect((await getGroups()).find((x) => x.id === g.id)?.archived).toBe(false)
})
it('批量邀请全量校验，激活码仅可用一次，持久化及日志无明文', async () => {
  login(coach)
  const rows = [
    { handle: 'Import_1', groupIds: ['team', 'icpc'] },
    { handle: 'Import_2', groupIds: [] },
  ]
  const cmd = () => approve('importUsers', '2', 1)
  await expect(
    importUsers([rows[0]!, { ...rows[1]!, handle: 'arenacoder' }], cmd()),
  ).rejects.toMatchObject({ code: 'DUPLICATE_HANDLE' })
  expect((await getAccounts()).some((a) => a.handle === 'Import_1')).toBe(false)
  const tokens = await importUsers(rows, cmd())
  const { handle, code } = tokens[0]!
  expect((await getRanking({ q: handle })).items).toHaveLength(0)
  await expect(getProfile(handle)).rejects.toMatchObject({ status: 404 })
  expect(JSON.stringify(logs()) + JSON.stringify(localStorage)).not.toContain(code)
  const invited = (await getAccounts()).find((x) => x.handle === handle)!
  expect(invited.invited).toBe(true)
  await expect(
    control({ type: 'approve', id: invited.id, confirmation: approve('approve', handle, 1) }),
  ).rejects.toMatchObject({ status: 409 })
  const credentials = { handle, password: 'test-only-111' }
  await expect(
    authenticate({ ...credentials, activationCode: 'wrong' }, true),
  ).rejects.toMatchObject({ status: 401 })
  expect(await authenticate({ ...credentials, activationCode: code }, true)).toMatchObject({
    status: 'active',
    role: 'member',
    groupIds: ['team', 'icpc'],
  })
  await expect(authenticate({ ...credentials, activationCode: code }, true)).rejects.toMatchObject({
    status: 409,
  })
  expect((await authenticate(credentials, false)).id).toBe(invited.id)
  expect(await getProfile(handle)).toEqual({ id: invited.id, handle, rating: null })
  expect((await getRanking({ q: handle })).items[0]).not.toHaveProperty('groupIds')
})
it('CSV 引号、换行、重复项、未知分组与公式转义', () => {
  expect(parseCsv('用户名,分组\r\n"abcd","a,b"\n"xy""z","abc\ndef"')).toEqual([
    ['abcd', 'a,b'],
    ['xy"z', 'abc\ndef'],
  ])
  expect(() => parseCsv('"open')).toThrow()
  const rows = previewImport('abc,新组\nABC\nbad name\nuser\n,', [{ handle: 'USER' }], [])
  expect(rows.every((r) => r.errors.length)).toBe(true)
  expect(rows[0]!.errors).toContain('未知分组 新组')
  for (const cell of ['=1', '+1', '-1', '@X', '  =2', '＝X', '\tname', '\nname', '－x'])
    expect(csvText([[cell]])).toContain('"\'')
  expect(csvText([[1, 'a,"b']])).toBe('\uFEFF"1","a,""b"')
})
it('首次通过按北京时间统计，重复 AC 去重，改判后重算', async () => {
  login('u10')
  const submit = () =>
    createSubmission({ problemId: 'T1001', language: 'cpp17', sourceCode: 'x' }, 'AC')
  const t = Date.parse('2026-10-10T15:59:59Z')
  vi.setSystemTime(t)
  const first = await submit()
  vi.setSystemTime(t + 7 * 86400000)
  await submit()
  vi.setSystemTime(Date.now() + 5000)
  login(coach)
  expect(await row('u10')).toMatchObject({ month: 1, week: 0, expected: 0 })
  const { row: r } = await getEntry(first.id)
  await moderate({
    type: 'override',
    id: first.id,
    verdict: 'WA',
    confirmation: approve('override', first.id, r.version),
  })
  expect(await row('u10')).toMatchObject({ month: 1, week: 1 })
  expect(percent(0, 0)).toBe('—')
})
it('赛后调组不改历史出勤，区分团队出勤与个人活跃，补题按个人计', async () => {
  const { id, start, submit, p } = await setup(coach, {
    visibilityScope: 'groups',
    allowedGroupIds: ['team'],
  })
  login(member)
  await signup(id, entry('红队', false, ['NorthWind']))
  vi.setSystemTime(start + 60000)
  await createSubmission(
    { problemId: p.id, contestId: id, language: 'cpp17', sourceCode: 'x' },
    'WA',
  )
  vi.setSystemTime(start + 181 * 60000)
  await submit()
  vi.setSystemTime(Date.now() + 5000)
  login(coach)
  await memberOf(await account(A), [])
  await contestWrite({ type: 'release', id, version: (await contestRead('info', id)).version })
  expect((await contestRead('board', id)).official).toBe(1)
  expect(await row(A)).toMatchObject({
    expected: 1,
    attended: 1,
    active: 0,
    missing: 1,
    upsolved: 0,
  })
  expect(await row()).toMatchObject({
    expected: 1,
    attended: 1,
    active: 1,
    missing: 1,
    upsolved: 1,
  })
  expect((await row('u10')).expected).toBe(0)
})
it('助教无权读取考核和成员或导入账号', async () => {
  login(A)
  for (const task of [
    () => getAssessment(period()),
    getGroups,
    getAccounts,
    () => importUsers([], approve('importUsers', '0', 1)),
  ])
    await expect(task()).rejects.toMatchObject({ status: 403 })
})
it('打星队参与训练不计出勤和补题，赛后新入队不追溯出勤', async () => {
  const { start, id, submit } = await setup(coach)
  login(member)
  await signup(id, entry('非正式队', true))
  vi.setSystemTime(start + 60000)
  await submit()
  vi.setSystemTime(start + 181 * 60000)
  const u = await authenticate({ handle: 'NewMember', password: 'test-pass-123' }, true)
  login(coach)
  expect(await row()).toMatchObject({ expected: 0, attended: 0, missing: 0 })
  expect((await row()).last).not.toBe(new Date(start + 60000).toISOString())
  expect((await row(u.id)).expected).toBe(0)
})
it('导入不能携带角色字段，账号审批和变更分组要求有效确认', async () => {
  login(coach)
  const item = { handle: 'InvalidUser', groupIds: ['team'], role: 'admin' }
  await expect(importUsers([item], approve('importUsers', '1', 1))).rejects.toMatchObject({
    status: 400,
  })
  await expect(
    control({ type: 'approve', id: 'u5', confirmation: approve('approve', 'wrong', 1) }),
  ).rejects.toMatchObject({ status: 400 })
  await expect(memberOf(await account(member), ['missing'])).rejects.toMatchObject({ status: 400 })
  expect((await account(member)).groupIds).toEqual(['team'])
})
it('分组页面可新建，考核表加载并筛选', async () => {
  login(coach)
  let page = await mount('/admin/groups')
  try {
    await button('新建分组')
    const name = main().querySelector<HTMLInputElement>('input[placeholder="分组名称"]')!
    name.value = '校内选拔'
    name.dispatchEvent(new Event('input', { bubbles: true }))
    await button('保存分组')
    await vi.waitFor(() => expect(main().textContent).toContain('校内选拔'))
  } finally {
    page.close()
  }
  page = await mount('/admin/training')
  try {
    await vi.waitFor(() => expect(main().textContent).toContain('ArenaCoder'))
    const term = main().querySelector<HTMLInputElement>('input[type=search]')!
    term.value = 'Nimbus'
    term.dispatchEvent(new Event('input', { bubbles: true }))
    await vi.waitFor(() => expect(main().querySelectorAll('tbody tr')).toHaveLength(1))
  } finally {
    page.close()
  }
})
