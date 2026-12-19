import { approve } from './confirmFixture'
import { expect, vi, beforeEach, afterEach } from 'vitest'
import { webcrypto } from 'node:crypto'
import { IDBFactory } from 'fake-indexeddb'
import { createApp } from 'vue'
import { createPinia, disposePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import App from '@/App.vue'
import { routes } from '@/router/routes'
import { installGuards } from '@/router/guards'
import { contestRead as read, contestWrite as write } from '@/api/admin/contests'
import { adminWrite } from '@/api/admin/problems'
import { createSubmission } from '@/api/submissions'
import type { ContestMutation, ContestAccessInfo, ContestSettings } from '@/types/admin-contest'
import type { AdminProblem, ProblemEdit } from '@/types/admin-problem'
declare const jsdom: { window: Window }
const A = 'u2',
  B = 'u8',
  C = 'u9'
const login = (id: string) => sessionStorage.setItem('oj:mock:viewer', id)
const edit = (p: AdminProblem, cmd: ProblemEdit) =>
  adminWrite({ ...cmd, id: p.id, version: p.version })
const update = (c: ContestAccessInfo, cmd: ContestMutation) =>
  write({
    ...cmd,
    id: c.id,
    version: c.version,
    confirmation:
      cmd.type === 'archive' ||
      cmd.type === 'cancel' ||
      cmd.type === 'unfreeze' ||
      cmd.type === 'reopen'
        ? approve(cmd.type, c.id, c.version)
        : undefined,
  })
const mutate = async (id: string, cmd: ContestMutation) => update(await read('info', id), cmd)
const statement = {
  statementMd: '保密原文',
  inputFormatMd: '整数',
  outputFormatMd: '和',
  timeLimitMs: 1000,
  memoryLimitMb: 256,
  samples: [],
}
const entry = (name: string, starred = false, handles: string[] = []) => ({
  name,
  starred,
  handles,
})
async function problem() {
  let p = await adminWrite({ type: 'create', title: '隐藏题目' })
  p = await edit(p, { type: 'statement', value: statement })
  p = await edit(p, { type: 'upload', files: [{ name: '01', input: '1', output: '2' }] })
  return edit(p, { type: 'verify', code: 'int main(){}', language: 'cpp17' })
}
const item = (p: AdminProblem) => ({
  problemId: p.id,
  revisionId: p.revision,
  visibility: 'private' as const,
})
async function setup(owner = A, options: Partial<ContestSettings> = {}) {
  login(owner)
  const p = await problem()
  let c = await write({ type: 'create', name: '校队训练' })
  const { settings } = await read('settings', c.id)
  c = await update(c, {
    type: 'settings',
    settings: { ...settings, requireApproval: false, ...options },
  })
  c = await update(c, { type: 'problems', items: [item(p)] })
  c = await update(c, { type: 'publish' })
  const start = Date.parse(c.startTime)
  return {
    c,
    p,
    id: c.id,
    start,
    submit: () =>
      createSubmission({ problemId: p.id, contestId: c.id, language: 'cpp17', sourceCode: 'abc' }),
  }
}
beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('sessionStorage', jsdom.window.sessionStorage)
  vi.stubGlobal('localStorage', jsdom.window.localStorage)
  vi.stubGlobal('crypto', webcrypto)
  vi.useFakeTimers({ toFake: ['Date'] })
  sessionStorage.clear()
  localStorage.clear()
  login(A)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})
async function mount(path: string) {
  const pinia = createPinia(),
    router = createRouter({ history: createMemoryHistory(), routes })
  const release = installGuards(router, pinia)
  await router.push(path)
  const app = createApp(App).use(pinia).use(router)
  app.mount(document.body.appendChild(document.createElement('div')))
  return {
    router,
    close() {
      release()
      app.unmount()
      disposePinia(pinia)
    },
  }
}
const main = () => document.querySelector('main')!
async function button(name: string) {
  await vi.waitFor(() =>
    expect([...main().querySelectorAll('button')].some((b) => b.textContent?.trim() === name)).toBe(
      true,
    ),
  )
  const b = [...main().querySelectorAll('button')].find((b) => b.textContent?.trim() === name)!
  expect(b.disabled).toBe(false)
  b.click()
}

export {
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
}
