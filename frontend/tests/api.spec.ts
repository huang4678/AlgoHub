import { describe, it, expect, expectTypeOf } from 'vitest'
import { createPinia } from 'pinia'
import { getProblems, getProblem, getRecommendations } from '@/api/problems'
import { getRanking, getCurrentUser, getRatingHistory } from '@/api/users'
import { getLists } from '@/api/lists'
import { getSubmissions } from '@/api/submissions'
import { statuses } from '@/api/mock/handlers/submissions'
import { makeSubmissions } from '@/api/mock/data/submissions'
import { useRecommendationsStore } from '@/stores/recommendations'
import { parseVerdict, difficulty, submissionAction } from '@/utils/problem'
import type { ContestDetail, ContestRun, ScoreboardCell, ScoreboardSnapshot } from '@/types/contest'
import type { SubmissionDetail } from '@/types/submission'

async function catalog() {
  const pages = await Promise.all([1, 2].map((page) => getProblems({ page, pageSize: 100 })))
  expect(pages.map((p) => p.items.length)).toEqual([100, 1])
  return pages.flatMap((p) => p.items)
}
describe('Mock 数据契约', () => {
  it('题号、估算难度和判题能力覆盖所有题目', async () => {
    const all = await catalog()
    expect(new Set(all.map((p) => p.displayId)).size).toBe(101)
    expect(all.every((p) => p.difficulty === null)).toBe(true)
    const local = all.filter((p) => p.source === 'local')
    const external = all.filter((p) => p.source !== 'local')
    expect(
      local.every((p) => p.judgeMode === 'local' && submissionAction(p).kind === 'editor'),
    ).toBe(true)
    expect(
      external.every(
        (p) =>
          p.judgeMode === 'external' &&
          p.supportedLanguages.length === 0 &&
          submissionAction(p).kind === 'external',
      ),
    ).toBe(true)
    const atc = await getProblem('ABC340D')
    expect(difficulty({ ...atc, difficulty: 0 })).toBe('估算难度 0 · 425 分')
    expect(
      submissionAction({ ...atc, judgeMode: 'remote', supportedLanguages: ['cpp17'] }),
    ).toEqual({ kind: 'editor', languages: ['cpp17'] })
    expect(submissionAction({ ...atc, judgeMode: 'remote' }).kind).toBe('disabled')
    expect(submissionAction({ ...atc, judgeMode: 'disabled' }).kind).toBe('disabled')
    expect(submissionAction({ ...atc, externalUrl: undefined }).kind).toBe('disabled')
  })
  it('判题结果归一化与可选源码、测试点契约', () => {
    expect(
      ['PE', 'Presentation Error', 'SYSTEM_ERROR', 'System Error', 'Cancelled', 'CANCELED'].map(
        parseVerdict,
      ),
    ).toEqual(['PE', 'PE', 'SYSTEM_ERROR', 'SYSTEM_ERROR', 'CANCELLED', 'CANCELLED'])
    expectTypeOf<SubmissionDetail['sourceCode']>().toEqualTypeOf<string | undefined>()
    expectTypeOf<SubmissionDetail>().toHaveProperty('testCases')
    expectTypeOf<SubmissionDetail>().not.toHaveProperty('tests')
  })
  it('公开比赛详情和封榜单元格不包含原始提交或隐藏结果', () => {
    expectTypeOf<ContestRun>().toMatchTypeOf<{ problemId: string; elapsedMs: number }>()
    expectTypeOf<ContestRun>().not.toHaveProperty('minute')
    expectTypeOf<ContestRun>().not.toHaveProperty('problemIndex')
    expectTypeOf<ContestDetail['teams'][number]>().not.toHaveProperty('runs')
    expectTypeOf<ScoreboardSnapshot['status']>().toEqualTypeOf<
      'live' | 'frozen' | 'resolving' | 'final'
    >()
    type Hidden = Extract<ScoreboardCell, { state: 'hidden' }>
    expectTypeOf<keyof Hidden>().toEqualTypeOf<'problemId' | 'state' | 'pendingCount'>()
  })
  it('101 个稳定题号与总编号，保留配分和难度的边界', async () => {
    const all = await catalog()
    expect(new Set(all.map((p) => p.id)).size).toBe(101)
    expect(all.map((p) => p.serialNo)).toEqual(Array.from({ length: 101 }, (_, i) => i + 1))
    expect(
      ['cf', 'atc', 'luogu', 'local'].map(
        (source) => all.filter((p) => p.source === source).length,
      ),
    ).toEqual([49, 40, 6, 6])
    expect(all.filter((p) => p.rating === null && p.points === null)).toHaveLength(6)
    expect(all.every((p) => !('ac' in p) && !('done' in p))).toBe(true)
    expect(
      all.filter((p) => p.source === 'atc').every((p) => p.rating === null && p.points != null),
    ).toBe(true)
    expect(difficulty(await getProblem('ABC340D'))).toBe('425 分')
    expect(difficulty({ ...all[0]!, rating: 0 })).toBe('Rating 0')
    expect(
      all.filter((p) => p.round?.code === '1548' && p.round.slot.startsWith('D')).map((p) => p.id),
    ).toEqual(['CF1548D1', 'CF1548D2'])
    expect(
      all.filter((p) => p.source !== 'local').every((p) => p.externalUrl?.startsWith('https://')),
    ).toBe(true)
  })
  it('数据副本隔离、分页和错误处理', async () => {
    const result = await getProblems({ page: 0, pageSize: -1 })
    expect(result).toMatchObject({ page: 1, pageSize: 20, total: 101 })
    result.items[0]!.tags.push('不存在的标签')
    expect((await getProblem('T1001')).tags).not.toContain('不存在的标签')
    expect((await getProblems({ page: 100 })).items).toEqual([])
    await expect(getProblem('99999')).rejects.toMatchObject({ status: 404 })
  })
  it('所有提交、题单和题库引用一致，通过状态来自完整提交记录', async () => {
    const all = await catalog()
    const runs = (await getSubmissions({ pageSize: 100 })).items
    expect(new Set(runs.map((r) => r.id)).size).toBe(42)
    expect(new Set(runs.map((r) => r.verdict))).toEqual(
      new Set(['AC', 'WA', 'MLE', 'TLE', 'RE', 'CE']),
    )
    const ids = new Set(all.map((p) => p.id))
    expect(
      runs.every((r) => ids.has(r.problemId) && Number.isFinite(Date.parse(r.submittedAt))),
    ).toBe(true)
    const solved = new Set(runs.filter((r) => r.verdict === 'AC').map((r) => r.problemId))
    for (const p of all) {
      const attempted = runs.some((r) => r.problemId === p.id)
      expect(p.status).toBe(solved.has(p.id) ? 'solved' : attempted ? 'attempted' : 'unsolved')
    }
    expect((await getProblem('T1002')).status).toBe('attempted')
    expect((await getProblem('CF1548B')).status).toBe('solved')
    const lists = (await getLists()).items
    expect(lists).toHaveLength(3)
    for (const list of lists) {
      expect(list.problemIds.every((id) => ids.has(id))).toBe(true)
      expect(list.solvedCount).toBe(list.problemIds.filter((id) => solved.has(id)).length)
    }
  })
  it('同题 AC 不被后来的 WA 覆盖，不同用户状态分离', () => {
    const run = makeSubmissions()[0]!
    const records = [
      run,
      { ...run, verdict: 'WA' as const },
      { ...run, userHandle: 'Bob', problemId: 'other' },
    ]
    expect(statuses(records).get(run.problemId)).toBe('solved')
    expect(statuses(records).has('other')).toBe(false)
    expect(statuses(records.slice(1)).get(run.problemId)).toBe('attempted')
  })
  it('模拟历史跨年、按上海日期滚动，并保留日间隔与先错后对', () => {
    const runs = makeSubmissions(new Date('2030-12-31T16:15:00Z'))
    expect(runs.every((r) => Date.parse(r.submittedAt) <= Date.parse('2030-12-31T16:15:00Z'))).toBe(
      true,
    )
    expect(runs[0]!.submittedAt.slice(0, 10)).toBe('2031-01-01')
    expect(new Set(runs.map((r) => r.submittedAt.slice(0, 10))).size).toBe(19)
    expect(runs.at(-1)!.submittedAt.slice(0, 10)).toBe('2030-10-16')
    const cf = runs.filter((r) => r.problemId === 'CF1548B').reverse()
    expect(cf[0]!.verdict).toBe('WA')
    expect(cf.filter((r) => r.verdict === 'AC').length).toBeGreaterThan(1)
  })
  it('兼容长短判题结果，不接受演示占位符', () => {
    expect(parseVerdict('Accepted')).toBe('AC')
    expect(parseVerdict('Time Limit Exceeded')).toBe('TLE')
    expect(parseVerdict('WRONG_ANSWER')).toBe('WA')
    expect(parseVerdict('RE')).toBe('RE')
    expect(() => parseVerdict('已记录 · 演示')).toThrow()
  })
  it('排行榜降序，同分并列并跳名次，筛选保留原排名', async () => {
    const { items } = await getRanking()
    expect(items).toHaveLength(12)
    expect(items.map((p) => p.rating)).toEqual(
      [...items].map((p) => p.rating).sort((a, b) => b! - a!),
    )
    const tied = items.filter((p) => p.rating === 1694)
    expect(tied).toHaveLength(2)
    expect(tied[0]!.rank).toBe(tied[1]!.rank)
    expect(items[items.indexOf(tied[1]!) + 1]!.rank).toBe(tied[0]!.rank! + 2)
    expect((await getRanking({ q: 'mint' })).items[0]!.rank).toBe(tied[0]!.rank)
    const me = await getCurrentUser()
    expect(me?.rating).toBe(1738)
    expect(await getRatingHistory(me!.handle)).toHaveLength(9)
  })
})
it.each([
  ['CF1548B', 'CF1548B'],
  ['1548B', 'CF1548B'],
  ['cf 1548 b', 'CF1548B'],
  ['abc340_d', 'ABC340D'],
  ['#0001', 'T1001'],
  ['区间和', 'T1001'],
  ['线段树', 'P3372'],
  ['CF1548D2', 'CF1548D2'],
  ['ABC340D', 'ABC340D'],
])('搜索 %s 优先命中 %s', async (q, id) => {
  const result = await getProblems({ q })
  expect(result.items[0]?.id).toBe(id)
  expect(result.items.length).toBeLessThanOrEqual(20)
})
it('推荐先选未通过且难度适中的题，连续两轮完整无重题', async () => {
  const pool = await getRecommendations()
  const rated = pool.filter((p) => p.rating != null)
  expect(Math.abs(rated[0]!.rating! - 1738)).toBeLessThan(300)
  expect(
    pool.slice(pool.findIndex((p) => p.status === 'solved')).every((p) => p.status === 'solved'),
  ).toBe(true)
  const store = useRecommendationsStore(createPinia())
  const ids: string[] = []
  for (let k = 0; k < 68; k++) {
    await store.next()
    const batch = store.items.map((p) => p.id)
    expect(new Set(batch).size).toBe(3)
    expect(batch.every((id) => !ids.slice(-3).includes(id))).toBe(true)
    ids.push(...batch)
  }
  expect(new Set(ids.slice(0, 101)).size).toBe(101)
  expect(new Set(ids.slice(101, 202)).size).toBe(101)
})
