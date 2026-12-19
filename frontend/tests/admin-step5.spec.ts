import { it, expect, vi } from 'vitest'
import { A, B, login, setup, mount, main, button, entry, mutate, problem } from './contestFixture'
import { approve } from './confirmFixture'
import {
  entries,
  moderate,
  getEntry,
  getJobs,
  compare,
  getSelection,
} from '@/api/admin/submissions'
import { signup, contestWrite, contestRead } from '@/api/admin/contests'
import { adminWrite } from '@/api/admin/problems'
import { control, getAccounts, getConfig, getLogs, getNodes } from '@/api/admin/control'
import { getDesk, previewRating, settleRating } from '@/api/admin/ratings'
import { getScoreboard } from '@/api/contests'
import { createSubmission, getSubmission } from '@/api/submissions'
import { getCurrentUser } from '@/api/users'
import { getProblem } from '@/api/problems'
import { demoLogin } from '@/api/mock/identity'
import { auditKey, logs } from '@/api/mock/repositories/audit'
import * as permissions from '@/utils/permissions'
import { similarity } from '@/utils/similarity'
import { submissionAccess } from '@/utils/submissionPermissions'
import { valid } from '@/api/validate'
import type { ControlCommand } from '@/types/control'
const coach = 'u3',
  admin = 'u4',
  member = 'u1',
  other = 'u10'
const denied = { status: 403 },
  invalid = { status: 400 },
  conflict = { status: 409 }
const query = { actor: '', action: '', from: '', to: '', page: 1 }
const sample = async (code = 'int main(){return 42;}', problemId = 'T1001') => {
  login(member)
  const s = await createSubmission({ sourceCode: code, problemId, language: 'cpp17' }, 'AC')
  vi.setSystemTime(Date.now() + 3000)
  login(coach)
  return s.id
}
async function match() {
  const { id, start, submit } = await setup(coach, { rated: true, freezeMinutes: 30 })
  login(member)
  await signup(id, entry('红队'))
  login(other)
  await signup(id, entry('蓝队'))
  vi.setSystemTime(start + 60000)
  login(member)
  const first = await submit()
  vi.setSystemTime(start + 120000)
  login(other)
  const second = await submit()
  vi.setSystemTime(start + 130000)
  login(coach)
  return { id, start, first: first.id, second: second.id }
}
it('口令、空原因、旧版本、重复请求均拦截，审计快照只含允许字段', async () => {
  login(admin)
  const base = approve('role', 'ArenaCoder', 1)
  const cmd = { type: 'role', role: 'ta', id: member, confirmation: base } as const
  for (const patch of [
    { confirmationText: '错误' },
    { reason: '    ' },
    { reason: '太短' },
    { action: 'disable' as const },
    { target: 'NorthWind' },
  ])
    await expect(control({ ...cmd, confirmation: { ...base, ...patch } })).rejects.toMatchObject(
      invalid,
    )
  await expect(
    control({ ...cmd, confirmation: { ...base, targetVersion: 2 } }),
  ).rejects.toMatchObject(conflict)
  await control(cmd)
  await expect(control(cmd)).rejects.toMatchObject(conflict)
  expect((await getAccounts()).find((p) => p.id === member)?.role).toBe('ta')
  const logs = await getLogs({ ...query, actor: 'koi', action: '修改角色' })
  const ok = logs.items.filter((x) => x.result === 'success')
  expect(ok).toHaveLength(1)
  expect(JSON.parse(ok[0]!.snapshot.before).role).toBe('member')
  expect(JSON.parse(ok[0]!.snapshot.after).role).toBe('ta')
  login(member)
  expect((await getCurrentUser())?.role).toBe('ta')
})
it('日志写入失败时业务写入撤销', async () => {
  login(admin)
  const set = localStorage.setItem
  vi.spyOn(Object.getPrototypeOf(localStorage), 'setItem').mockImplementation(function (
    this: Storage,
    ...args: unknown[]
  ) {
    if (args[0] === auditKey) throw Error('quota')
    set.call(this, String(args[0]), String(args[1]))
  })
  await expect(
    control({ type: 'disable', id: member, confirmation: approve('disable', 'ArenaCoder', 1) }),
  ).rejects.toMatchObject({ status: 507 })
  expect((await getAccounts()).find((p) => p.id === member)?.status).toBe('active')
})
it('禁止自禁、降级自身和教练越权，恢复后旧会话仍失效', async () => {
  login(admin)
  await expect(
    control({ type: 'disable', id: admin, confirmation: approve('disable', 'Koi', 1) }),
  ).rejects.toMatchObject({ status: 409, code: 'LAST_ADMIN_PROTECTED' })
  await expect(
    control({ type: 'role', id: admin, role: 'member', confirmation: approve('role', 'Koi', 1) }),
  ).rejects.toMatchObject({ status: 409, code: 'LAST_ADMIN_PROTECTED' })
  login(coach)
  await expect(
    control({ type: 'disable', id: admin, confirmation: approve('disable', 'Koi', 1) }),
  ).rejects.toMatchObject(denied)
  await expect(
    control({
      type: 'role',
      id: member,
      role: 'admin',
      confirmation: approve('role', 'ArenaCoder', 1),
    }),
  ).rejects.toMatchObject(denied)
  await expect(control({ type: 'disable', id: member } as ControlCommand)).rejects.toMatchObject(
    invalid,
  )
  await control({ type: 'disable', id: member, confirmation: approve('disable', 'ArenaCoder', 1) })
  login(member)
  expect(await getCurrentUser()).toBeNull()
  login(coach)
  await control({ type: 'restore', id: member, confirmation: approve('restore', 'ArenaCoder', 2) })
  login(member)
  expect(await getCurrentUser()).toBeNull()
  expect(demoLogin(member).status).toBe('active')
})
it('系统配置、节点和审计限超管，维护开关约束提交', async () => {
  login(coach)
  for (const fn of [getConfig, getNodes, () => getLogs(query)])
    await expect(fn()).rejects.toMatchObject(denied)
  login(admin)
  expect((await getNodes()).length).toBeGreaterThan(0)
  const value = { ...(await getConfig()), maintenance: true }
  await control({
    type: 'settings',
    value,
    confirmation: approve('settings', 'SYSTEM', value.version),
  })
  await expect(sample()).rejects.toMatchObject({ status: 503 })
})
it('归档、取消和提前解封均校验确认信息', async () => {
  const p = await problem()
  await expect(adminWrite({ type: 'archive', id: p.id, version: p.version })).rejects.toMatchObject(
    invalid,
  )
  const { id, start } = await setup()
  const { version } = await contestRead('info', id)
  await expect(contestWrite({ type: 'cancel', id, version })).rejects.toMatchObject(invalid)
  vi.setSystemTime(start + 1000)
  const frozen = await mutate(id, { type: 'freeze' })
  await expect(
    contestWrite({ type: 'unfreeze', id, version: frozen.version }),
  ).rejects.toMatchObject(invalid)
  await mutate(id, { type: 'unfreeze' })
  login(admin)
  expect((await getLogs({ ...query, action: '提前解封' })).items.map((l) => l.result)).toEqual([
    'success',
    'failed',
  ])
})
it('TA 按归属监管练习，比赛权限优先，同队不能重测', async () => {
  const id = await sample()
  login(A)
  expect((await getEntry(id)).sourceCode).toContain('42')
  expect(
    submissionAccess((await getCurrentUser())!, {
      contestId: 'c-1',
      ownsProblem: true,
      managesRuns: false,
      ownTeam: false,
    }).visible,
  ).toBe(false)
  expect(
    submissionAccess((await getCurrentUser())!, {
      contestId: 'c-1',
      ownsProblem: true,
      managesRuns: true,
      ownTeam: true,
    }).rejudge,
  ).toBe(false)
  await expect(moderate({ type: 'rejudge', ids: [id] })).rejects.toMatchObject(denied)
  login(B)
  expect((await entries({ q: id })).total).toBe(0)
  await expect(getEntry(id)).rejects.toMatchObject(denied)
  await expect(moderate({ type: 'single', id })).rejects.toMatchObject(denied)
  const c = await match()
  await mutate(c.id, { type: 'grant', userId: B, permissions: ['manage_registration'] })
  login(B)
  await expect(getEntry(c.first)).rejects.toMatchObject(denied)
})
it('批量重测先鉴权再校验目标，拒绝与参数错误分别记录', async () => {
  for (const ids of [[], ['x', 'x']]) {
    login(A)
    await expect(moderate({ type: 'rejudge', ids })).rejects.toMatchObject(denied)
    expect(logs()[0]).toMatchObject({ action: '批量重新评测', result: 'denied', operatorId: A })
    login(coach)
    await expect(moderate({ type: 'rejudge', ids })).rejects.toMatchObject(invalid)
    expect(logs()[0]).toMatchObject({ action: '批量重新评测', result: 'failed', operatorId: coach })
  }
  expect(await getJobs()).toHaveLength(0)
})
it('查重权限独立于批量重测，能勾选两条提交完成对照', async () => {
  const ids = [await sample(), await sample()]
  const original = permissions.hasCapability
  vi.spyOn(permissions, 'hasCapability').mockImplementation(
    (user, cap) => cap !== 'submission:batch_rejudge' && original(user, cap),
  )
  const page = await mount('/admin/submissions')
  try {
    await vi.waitFor(() => expect(main().querySelector('tbody tr')).toBeTruthy())
    expect(main().textContent).not.toMatch(/选择本页可重测项|选择全部筛选结果|批量重测/)
    expect(main().querySelector('thead')?.textContent).toContain('选择')
    for (const id of ids) {
      main().querySelector<HTMLInputElement>(`tbody input[value="${id}"]`)!.click()
      await Promise.resolve()
    }
    await button('对照源码')
    await vi.waitFor(() => expect(main().textContent).toContain('代码对照'))
    await button('清空选择')
    await vi.waitFor(() => expect(main().querySelectorAll('tbody input:checked')).toHaveLength(0))
  } finally {
    page.close()
  }
})
it('批量重测固定目标，取消剩余任务，保留已完成版本', async () => {
  const id = await sample(),
    second = await sample()
  const set = await getSelection({ q: id })
  expect(set.ids).toEqual([id])
  await expect(moderate({ type: 'rejudge', ids: [id] })).rejects.toMatchObject(invalid)
  const ids = [id, second],
    target = '2/' + [...ids].sort().join(',')
  const confirmation = approve('rejudge', target, set.version)
  await expect(moderate({ type: 'rejudge', ids: [id], confirmation })).rejects.toMatchObject(
    invalid,
  )
  await moderate({ type: 'rejudge', ids, confirmation })
  expect((await getEntry(id)).row.verdict).toBe('JUDGING')
  const job = (await getJobs())[0]!
  vi.setSystemTime(Date.now() + 2150)
  await moderate({ type: 'stop', jobId: job.id })
  expect((await getJobs())[0]).toMatchObject({ completed: 1, status: 'cancelled' })
  const { snapshot } = JSON.parse(localStorage.getItem(auditKey)!)[0]
  expect(JSON.parse(snapshot.before).status).toBe('running')
  expect(JSON.parse(snapshot.after)).toEqual({
    status: 'cancelled',
    total: 2,
    failed: 0,
    completed: 1,
  })
  expect((await getEntry(id)).versions).toHaveLength(2)
  expect((await getEntry(second)).versions).toHaveLength(1)
  login(member)
  expect((await getSubmission(second)).verdict).toBe('AC')
})
it('改判后另一有效 AC 保留，重测按原始模拟结果恢复', async () => {
  async function practice() {
    login(other)
    const s = await createSubmission(
      { sourceCode: 'int main(){}', language: 'cpp17', problemId: 'T1001' },
      'AC',
    )
    vi.setSystemTime(Date.now() + 3000)
    login(coach)
    return s.id
  }
  const first = await practice(),
    second = await practice()
  for (const id of [first, second]) {
    login(coach)
    const { row } = await getEntry(id)
    await moderate({
      type: 'override',
      id,
      verdict: 'WA',
      confirmation: approve('override', id, row.version),
    })
    login(other)
    expect((await getSubmission(id)).verdict).toBe('WA')
    expect((await getProblem('T1001')).status).toBe(id === first ? 'solved' : 'attempted')
  }
  login(A)
  await moderate({ type: 'single', id: first })
  vi.setSystemTime(Date.now() + 3000)
  expect((await getEntry(first)).versions.map((v) => v.verdict)).toEqual(['AC', 'WA', 'AC'])
})
it.each(['team', 'participant', 'submission'] as const)(
  '处罚 %s 将一血转移，撤销后复原',
  async (scope) => {
    const { id, first } = await match()
    const { row } = await getEntry(first)
    await moderate({
      type: 'dq',
      scope,
      id: first,
      confirmation: approve('dq', first, row.version),
    })
    const board = await getScoreboard(id, 'public', 0)
    expect(valid.board(board)).toBe(true)
    expect(board.rows[0]).toMatchObject({ rank: 1, cells: [{ firstToSolve: true }] })
    expect(board.totals[0]?.solved).toBe(1)
    expect(!!board.rows[1]?.dq).toBe(scope !== 'submission')
    const punished = (await getEntry(first)).row
    await moderate({
      type: 'revoke',
      id: first,
      sanctionId: punished.sanctions[0]!.id,
      confirmation: approve('revoke', first, punished.version),
    })
    const after = await getScoreboard(id, 'public', 0)
    expect(after.rows[0]?.teamId).not.toBe(board.rows[0]?.teamId)
    expect(after.totals[0]?.solved).toBe(2)
  },
)
it('终榜及结算锁定，必须先回滚再撤回终榜', async () => {
  const { id, first, start } = await match()
  vi.setSystemTime(start + 181 * 60000)
  await mutate(id, { type: 'resolve' })
  await expect(moderate({ type: 'single', id: first })).rejects.toMatchObject(conflict)
  await mutate(id, { type: 'release' })
  const p = await previewRating(id)
  await expect(
    settleRating({ type: 'publish', contestId: id, token: p.token }),
  ).rejects.toMatchObject(invalid)
  await settleRating({
    type: 'publish',
    contestId: id,
    token: p.token,
    confirmation: approve('publish', id, p.version),
  })
  await expect(mutate(id, { type: 'reopen' })).rejects.toMatchObject(conflict)
  const r = (await getDesk()).records[0]!
  await expect(
    settleRating({ type: 'rollback', id: r.id, reason: '请求回滚积分' }),
  ).rejects.toMatchObject(invalid)
  const confirmation = approve('rollback', id, r.version)
  await settleRating({ type: 'rollback', id: r.id, reason: confirmation.reason, confirmation })
  await expect(moderate({ type: 'single', id: first })).rejects.toMatchObject(conflict)
  await mutate(id, { type: 'reopen' })
  await moderate({ type: 'single', id: first })
  await expect(mutate(id, { type: 'release' })).rejects.toMatchObject(conflict)
})
it('相似度忽略注释和框架行，人工复核不会自动处罚，审计中不含源码', async () => {
  const left = await sample('int SECRET = 42; int main(){return SECRET;}'),
    right = await sample('#include <iostream>\nint SECRET=42; /*xx*/ int main(){return SECRET;}')
  const pair = await compare(left, right)
  expect(similarity(pair.left, pair.right, pair.language).score).toBe(100)
  await moderate({ type: 'review', left, right, status: '确认违规' })
  expect((await compare(left, right)).review?.status).toBe('确认违规')
  expect((await getEntry(left)).row.verdict).toBe('AC')
  login(admin)
  expect(JSON.stringify(await getLogs(query))).not.toContain('SECRET')
})
it('监管页口令及原因必填，批量任务进入队列', async () => {
  await sample()
  const page = await mount('/admin/submissions')
  try {
    await vi.waitFor(() => expect(main().querySelector('tbody input')).toBeTruthy())
    main().querySelector<HTMLInputElement>('tbody input')!.click()
    await Promise.resolve()

    const dialog = document.querySelector<HTMLDialogElement>(
      'dialog[aria-labelledby=danger-title]',
    )!
    dialog.showModal = () => {
      dialog.open = true
    }
    dialog.close = () => {
      dialog.open = false
    }
    await button('批量重测 · 1')
    const input = document.querySelector<HTMLInputElement>('[aria-label="确认口令"]')!,
      area = document.querySelector<HTMLTextAreaElement>('dialog textarea')!
    const submit = dialog.querySelector<HTMLButtonElement>('form button.primary')!
    expect(submit.disabled).toBe(true)
    input.value = 'REJUDGE 1'
    input.dispatchEvent(new Event('input'))
    area.value = '   '
    area.dispatchEvent(new Event('input'))
    await Promise.resolve()
    expect(submit.disabled).toBe(true)
    area.value = '更换数据后重测'
    area.dispatchEvent(new Event('input'))
    await vi.waitFor(() => expect(submit.disabled).toBe(false))
    submit.click()
    await vi.waitFor(() => expect(main().textContent).toContain('重测任务'))
  } finally {
    page.close()
  }
})
