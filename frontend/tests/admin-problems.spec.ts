import { approve } from './confirmFixture'
import { it, expect, vi, beforeEach, afterEach } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { createApp, nextTick, type Component } from 'vue'
import { createPinia, disposePinia } from 'pinia'
import ProblemBasic from '@/components/admin/ProblemBasic.vue'
import CollaboratorsPanel from '@/components/admin/CollaboratorsPanel.vue'
import { useAuthStore } from '@/stores/auth'
import * as accounts from '@/api/mock/data/users'
import { readFile, upload } from '@/api/mock/repositories/testFiles'
import { adminRead as read, adminWrite as write } from '@/api/admin/problems'
import {
  getBankMeta,
  getProblems,
  getProblem,
  getProblemDetail,
  getRecommendations,
} from '@/api/problems'
import { createSubmission, getSubmissions } from '@/api/submissions'
import { getListProblems } from '@/api/mock/handlers/lists'
import { lists } from '@/api/mock/data/lists'
import { pairFiles } from '@/utils/adminProblem'
import { webcrypto } from 'node:crypto'
import type { AdminProblem, ProblemEdit } from '@/types/admin-problem'
declare const jsdom: { window: Window }
const login = (id: string) => sessionStorage.setItem('oj:mock:viewer', id)
const create = () => write({ type: 'create', title: '新题测试' })
const edit = (p: AdminProblem, cmd: ProblemEdit) =>
  write({
    ...cmd,
    id: p.id,
    version: p.version,
    confirmation:
      cmd.type === 'transfer' || cmd.type === 'archive'
        ? approve(cmd.type, p.id, p.version)
        : undefined,
  })
const pair = { name: '01', input: '3', output: '6' }
const statement = {
  statementMd: '$x$',
  inputFormatMd: '输入',
  outputFormatMd: '输出',
  samples: [],
  timeLimitMs: 1000,
  memoryLimitMb: 256,
}
const verify = { type: 'verify', code: 'int main(){}', language: 'cpp17' } as const
it('工作台待发布含已上线的新草稿，工作台与题目列表统计一致', async () => {
  const seed = await read('info', { id: 'T1002' })
  const draft = await edit(seed, { type: 'statement', value: statement })
  const archived = await create()
  await edit(archived, { type: 'archive' })
  const info = await read('overview')
  expect(info.drafts).toBe(1)
  expect((await read('list', { task: 'active' })).total).toBe(info.count)
  expect((await read('list', { task: 'unchecked' })).total).toBe(info.unchecked)
  expect((await read('list', { task: 'unpublished' })).items.map((x) => x.id)).toEqual([draft.id])
  expect((await getProblemDetail(seed.id)).statementMd).not.toBe(statement.statementMd)
})
it('教练全站权限不会把其他人管理的题目算作受邀协作', async () => {
  const p = await create()
  login('u3')
  expect((await read('list', { scope: 'shared' })).total).toBe(0)
  login('u8')
  await edit(p, { type: 'grant', userId: 'u3', permissions: ['view'] })
  login('u3')
  expect((await read('list', { scope: 'shared' })).items.map((x) => x.id)).toEqual([p.id])
})
it('公开题面不会产生误记，未发布版本需要记录接触', async () => {
  const id = 'T1002'
  const p = await read('info', { id })
  await read('statement', { id })
  expect(await read('exposures', { id })).toHaveLength(0)
  await edit(p, { type: 'statement', value: statement })
  await read('statement', { id, revision: 1 })
  await read('statement', { id })
  const rows = await read('exposures', { id })
  expect(rows.map((x) => x.action).sort()).toEqual(['edit', 'view'])
  expect(rows.every((x) => x.revisionId === 2)).toBe(true)
})
it('验题权限包含题面，不能下载测试点，也不能自行发布', async () => {
  const p = await edit(await create(), { type: 'grant', userId: 'u2', permissions: ['verify'] })
  login('u2')
  const id = p.id
  expect((await read('info', { id })).myPermissions).toEqual(['view', 'verify'])
  await read('statement', { id })
  await expect(read('file', { id, testId: '1', download: true })).rejects.toMatchObject({
    status: 403,
  })
  await expect(edit(p, { type: 'publish' })).rejects.toMatchObject({ status: 403 })
})
beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('sessionStorage', jsdom.window.sessionStorage)
  vi.stubGlobal('localStorage', jsdom.window.localStorage)
  vi.stubGlobal('crypto', webcrypto)
  sessionStorage.clear()
  localStorage.clear()
  login('u8')
})
afterEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
function editorApp(component: Component, p: AdminProblem) {
  const save = vi.fn().mockResolvedValue(true)
  return { app: createApp(component, { p, save, busy: false }), save }
}
it('五个数字框阻止小数提交，允许整数和可选空值', async () => {
  const p = await create()
  const { app, save } = editorApp(ProblemBasic, p)
  const host = document.createElement('div')
  app.mount(host)
  try {
    const form = host.querySelector('form')!
    const fields = [...form.querySelectorAll<HTMLInputElement>('input[type=number]')]
    expect(fields).toHaveLength(5)
    for (const field of fields) {
      expect(field.step).toBe('1')
      const original = field.value
      field.value = '12.5'
      field.dispatchEvent(new Event('input'))
      expect(field.validity.stepMismatch).toBe(true)
      form.requestSubmit()
      field.value = original
      field.dispatchEvent(new Event('input'))
    }
    expect(save).not.toHaveBeenCalled()
    await nextTick()
    expect(form.checkValidity()).toBe(true)
    form.requestSubmit()
    expect(save).toHaveBeenCalledWith({
      type: 'basic',
      value: expect.objectContaining({
        rating: null,
        points: null,
        difficulty: null,
        timeLimitMs: 1000,
        memoryLimitMb: 256,
      }),
    })
  } finally {
    app.unmount()
  }
})
it('协作者弹窗重新打开时读取最新角色，降权后立即拒绝授权和转移，仍可移除', async () => {
  const p = await create()
  const original = accounts.sessionUser
  const pinia = createPinia()
  const auth = useAuthStore(pinia)
  await auth.ensureReady()
  const { app } = editorApp(CollaboratorsPanel, p)
  app.use(pinia)
  const host = document.createElement('div')
  app.mount(host)
  try {
    const dialog = host.querySelector('dialog')!
    dialog.showModal = () => {
      dialog.open = true
    }
    const candidate = () => host.querySelector('option[value="u1"]')
    await vi.waitFor(() => expect(host.querySelector('.split-head button')).toBeTruthy())
    expect(candidate()).toBeNull()
    const role = vi
      .spyOn(accounts, 'sessionUser')
      .mockImplementation((user) =>
        user.id === 'u1' ? { ...original(user), role: 'ta' } : original(user),
      )
    host.querySelector<HTMLButtonElement>('.split-head button')!.click()
    await vi.waitFor(() => expect(candidate()?.textContent).toBe('ArenaCoder'))
    const next = await edit(p, { type: 'grant', userId: 'u1', permissions: ['view'] })
    role.mockRestore()
    expect((await read('collaborators', { id: p.id })).people.some((x) => x.id === 'u1')).toBe(
      false,
    )
    await expect(
      edit(next, { type: 'grant', userId: 'u1', permissions: ['verify'] }),
    ).rejects.toMatchObject({ status: 403 })
    login('u3')
    await expect(edit(next, { type: 'transfer', userId: 'u1' })).rejects.toMatchObject({
      status: 403,
    })
    await edit(next, { type: 'grant', userId: 'u1', permissions: [] })
    expect((await read('collaborators', { id: p.id })).members).toEqual([])
  } finally {
    app.unmount()
    disposePinia(pinia)
  }
})
it('IndexedDB 批量写入后重新打开数据库读取，隔离文件快照', async () => {
  const open = vi.spyOn(indexedDB, 'open')
  const other = { name: '02', input: '一二三', output: '' }
  const rows = await upload('T1007', [pair, other], [])
  const first = await readFile(rows[0]!.id)
  expect(first).toEqual(pair)
  first.input = 'changed'
  expect(await readFile(rows[0]!.id)).toEqual(pair)
  expect(await readFile(rows[1]!.id)).toEqual(other)
  expect(open).toHaveBeenCalledWith('arena-problem-files', 1)
  await expect(readFile('missing')).rejects.toMatchObject({ status: 404 })
})
it('IndexedDB 批量写入遇到重复主键会整批回滚', async () => {
  const key = crypto.randomUUID()
  vi.spyOn(crypto, 'randomUUID').mockReturnValue(key)
  await expect(upload('T1007', [pair, { ...pair, name: '02' }], [])).rejects.toMatchObject({
    status: 507,
  })
  await expect(readFile(key)).rejects.toMatchObject({ status: 404 })
})
it('IndexedDB 不可用时报告存储错误，不在内存中伪造保存成功', async () => {
  vi.stubGlobal('indexedDB', undefined)
  await expect(upload('T1007', [pair], [])).rejects.toMatchObject({ status: 507 })
})
it('A 无权查看 B 草稿，授权后按实际读取记录，撤销后日志永久保留', async () => {
  let p = await create()
  const id = p.id
  login('u2')
  expect((await read('list', { q: id })).total).toBe(0)
  for (const k of ['info', 'statement', 'tests', 'versions', 'exposures'] as const)
    await expect(read(k, { id })).rejects.toMatchObject({ status: 403 })
  login('u8')
  p = await edit(p, { type: 'grant', userId: 'u2', permissions: ['view'] })
  login('u2')
  expect((await read('list', { q: id })).items[0]?.myPermissions).toEqual(['view'])
  expect(await read('info', { id })).not.toHaveProperty('statement')
  login('u8')
  expect((await read('exposures', { id })).map((x) => x.action)).toEqual(['create'])
  login('u2')
  await read('statement', { id })
  await expect(read('exposures', { id })).rejects.toMatchObject({ status: 403 })
  login('u8')
  p = await edit(p, { type: 'grant', userId: 'u2', permissions: [] })
  await edit(p, { type: 'archive' })
  login('u2')
  await expect(read('statement', { id })).rejects.toMatchObject({ status: 403 })
  login('u3')
  expect(await read('exposures', { id })).toContainEqual(
    expect.objectContaining({ userId: 'u2', action: 'view' }),
  )
})
it('管理数据可以单独授权，访问数据必须记录，不能读题面或发布', async () => {
  const p = await edit(await create(), {
    type: 'grant',
    userId: 'u2',
    permissions: ['manage_data'],
  })
  login('u2')
  const next = await edit(p, { type: 'upload', files: [pair] })
  const id = p.id
  const testId = (await read('tests', { id }))[0]!.id
  await expect(read('statement', { id })).rejects.toMatchObject({ status: 403 })
  await expect(edit(next, { type: 'publish' })).rejects.toMatchObject({ status: 403 })
  for (const download of [false, true])
    expect(await read('file', { id, testId, download })).toEqual(pair)
  login('u8')
  expect((await read('exposures', { id })).map((x) => x.action)).toEqual(
    expect.arrayContaining(['upload_data', 'download_data', 'preview_data']),
  )
})
it('协作管理员不能给自己、他人提权或移除创建者', async () => {
  const p = await edit(await create(), {
    type: 'grant',
    userId: 'u2',
    permissions: ['view', 'manage_collaborators'],
  })
  login('u2')
  for (const userId of ['u2', 'u3', 'u8', 'u1'])
    await expect(
      edit(p, { type: 'grant', userId, permissions: ['publish'] }),
    ).rejects.toMatchObject({ status: 403 })
  await expect(edit(p, { type: 'transfer', userId: 'u2' })).rejects.toMatchObject({ status: 403 })
  await expect(
    edit(p, { type: 'grant', userId: 'u3', permissions: ['manage_collaborators'] }),
  ).rejects.toMatchObject({ status: 403 })
})
it('对同一版本并发修改时拒绝覆盖，编辑权限隐含查看权限', async () => {
  const p = await edit(await create(), {
    type: 'grant',
    userId: 'u2',
    permissions: ['edit_statement'],
  })
  login('u2')
  await read('statement', { id: p.id })
  await edit(p, { type: 'statement', value: statement })
  login('u8')
  await expect(edit(p, { type: 'statement', value: statement })).rejects.toMatchObject({
    status: 409,
  })
})
it('验题与练习记录隔离，发布版本可提交，修改数据后需重新验题', async () => {
  let p = await create()
  const id = p.id
  await expect(getBankMeta()).resolves.toMatchObject({ counts: { all: 101 } })
  await expect(getProblem(id)).rejects.toMatchObject({ status: 404 })
  await expect(edit(p, { type: 'publish' })).rejects.toMatchObject({ status: 422 })
  p = await edit(p, { type: 'statement', value: statement })
  p = await edit(p, { type: 'upload', files: [pair] })
  await expect(edit(p, { type: 'upload', files: [pair] })).rejects.toMatchObject({ status: 409 })
  p = await edit(p, { ...verify, mockResult: 'failed' })
  await expect(edit(p, { type: 'publish' })).rejects.toMatchObject({ status: 422 })
  p = await edit(p, verify)
  expect((await getSubmissions({})).total).toBe(0)
  p = await edit(p, { type: 'publish' })
  login('u1')
  expect((await getProblems({ q: id })).total).toBe(1)
  expect((await getBankMeta()).counts.all).toBe(102)
  expect((await getRecommendations()).some((x) => x.id === id)).toBe(true)
  const detail = await getProblemDetail(id)
  expect(detail.statementMd).toBe('$x$')
  for (const k of ['ownerId', 'tests', 'solution', 'collaborators', 'myPermissions'])
    expect(detail).not.toHaveProperty(k)
  await createSubmission({ problemId: id, language: 'cpp17', sourceCode: 'x' })
  login('u8')
  p = await edit(p, { type: 'statement', value: { ...statement, statementMd: '私有更新' } })
  expect((await getProblemDetail(id)).statementMd).toBe('$x$')
  p = await edit(p, verify)
  p = await edit(p, {
    type: 'enable',
    testId: (await read('tests', { id }))[0]!.id,
    enabled: false,
  })
  expect(p.verification).toBe('outdated')
  await expect(edit(p, { type: 'publish' })).rejects.toMatchObject({ status: 422 })
  p = await edit(p, { type: 'withdraw' })
  expect((await getProblems({ q: id })).total).toBe(0)
  await expect(getProblemDetail(id)).rejects.toMatchObject({ status: 404 })
  expect((await getRecommendations()).some((x) => x.id === id)).toBe(false)
  await edit(p, { type: 'archive' })
  expect((await read('versions', { id })).length).toBeGreaterThan(2)
})
it('归档后题单不再包含该题', async () => {
  login('u4')
  const list = lists[0]!
  const id = list.problemIds[0]!
  await edit(await read('info', { id }), { type: 'archive' })
  expect((await getListProblems(list.id, {})).items.some((x) => x.id === id)).toBe(false)
})
it('统计按所有权、协作与角色区分', async () => {
  const first = await read('overview')
  expect(first.pendingMembers).toBeUndefined()
  await create()
  expect((await read('overview')).count).toBe(first.count + 1)
  login('u3')
  expect((await read('overview')).count).toBe(102)
  expect((await read('overview')).pendingMembers).toBe(1)
  login('u1')
  await expect(read('overview')).rejects.toMatchObject({ status: 403 })
})
it('外站导入去重，保留人工字段，AtCoder 编号和洛谷链接可识别', async () => {
  await expect(write({ type: 'import', input: 'CF1234B' })).rejects.toMatchObject({ status: 403 })
  login('u3')
  expect(
    (await read('external', { input: 'https://codeforces.com/problemset/problem/1548/B' }))
      .existingId,
  ).toBe('CF1548B')
  expect(
    (await read('external', { input: 'https://atcoder.jp/contests/abc400/tasks/abc400_a' })).id,
  ).toBe('ABC400A')
  expect((await read('external', { input: 'P1234' })).source).toBe('luogu')
  let p = await write({ type: 'import', input: 'CF1234B' })
  await expect(write({ type: 'import', input: p.id })).rejects.toMatchObject({ status: 409 })
  p = await edit(p, {
    type: 'basic',
    value: { ...p, title: '保留名称', rating: 1345, difficulty: 0, points: 300 },
  })
  p = await edit(p, { type: 'sync' })
  expect(p.title).toBe('保留名称')
  p = await edit(p, { type: 'publish' })
  expect(await getProblem(p.id)).toMatchObject({
    title: '保留名称',
    rating: 1345,
    difficulty: 0,
    points: 300,
    judgeMode: 'external',
  })
})
it('按文件名配对校验，空输出合法', async () => {
  const file = (name: string) =>
    ({ name, size: 0, arrayBuffer: async () => new ArrayBuffer(0) }) as File
  await expect(pairFiles([file('1.in')])).rejects.toThrow('缺少')
  await expect(pairFiles([file('1.in'), file('1.IN')])).rejects.toThrow('重复')
  expect(await pairFiles([file('1.out'), file('1.in')])).toEqual([
    { name: '1', input: '', output: '' },
  ])
})
