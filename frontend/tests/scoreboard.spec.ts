import { expect, it, vi, afterEach } from 'vitest'
import type { ContestRun, ScoreboardCell } from '@/types/contest'
import { boardResult, rankTeams, nextReveal, scoreContest } from '@/utils/scoreboard'
import { getContest, getScoreboard } from '@/api/contests'
import { createSubmission } from '@/api/submissions'
import { getContest as fixture } from '@/api/mock/data/schedule'

const contest = fixture('4')
const minute = 60000
function run(
  ms: number,
  verdict: ContestRun['verdict'] = 'AC',
  teamId = 't1',
  id = String(ms),
): ContestRun {
  return {
    teamId,
    problemId: 'T1001',
    elapsedMs: ms,
    verdict,
    id,
    submittedAt: new Date(Date.parse(contest.startTime) + ms).toISOString(),
  }
}
afterEach(() => vi.useRealTimers())
it('只累计首次 AC 前的计罚错误，非计罚提交保留次数', () => {
  const exempt = ['CE', 'CANCELLED', 'SYSTEM_ERROR'] as const
  const bad = ['WA', 'TLE', 'MLE', 'RE', 'PE', 'OLE'] as const
  const data = exempt.map((v, i) => run(i, v))
  expect(boardResult('T1001', data)).toMatchObject({
    state: 'attempted',
    wrongAttempts: 0,
    attempts: 3,
  })
  const input = [
    ...data,
    ...bad.map((v, i) => run(i + 10, v)),
    run(21),
    run(23, 'WA'),
    run(24),
  ].reverse()
  const before = structuredClone(input)
  const c = boardResult('T1001', input)
  expect(c).toMatchObject({ state: 'solved', wrongAttempts: 6, acceptedAtMs: 21 })
  expect(input).toEqual(before)
  expect(rankTeams([{ teamId: 'a', cells: [c] }], contest)[0]?.penaltyMinutes).toBe(120)
})
it('同毫秒的一血按服务端序号，缺失时按原始顺序，与字符串 ID 无关', () => {
  const a = run(1, 'AC', 't1', 't1-9'),
    b = run(1, 'AC', 't2', 't1-10')
  const winner = (data: ContestRun[]) =>
    scoreContest(contest, data).rows.find((r) =>
      r.cells.some((c) => c.state === 'solved' && c.firstToSolve),
    )?.teamId
  expect(winner([a, b])).toBe('t1')
  expect(
    winner([
      { ...a, sequence: 10 },
      { ...b, sequence: 9 },
    ]),
  ).toBe('t2')
  expect(
    boardResult('T1001', [
      { ...a, sequence: 10 },
      { ...b, teamId: 't1', sequence: 9, verdict: 'WA' },
    ]),
  ).toMatchObject({ wrongAttempts: 1 })
})
it('排名按通过数、总罚时、可配置的最后通过时间排序，完全相同并列且保持稳定', () => {
  const ac = (ms: number): ScoreboardCell => boardResult('T1001', [run(ms)])
  const entries = [
    { teamId: 'b', cells: [ac(101)] },
    { teamId: 'z', cells: [ac(100), ac(200)] },
    { teamId: 'a', cells: [ac(101)] },
    { teamId: 'c', cells: [ac(102)] },
  ]
  const ranked = rankTeams(entries, contest)
  expect(ranked.map((r) => r.teamId)).toEqual(['z', 'a', 'b', 'c'])
  expect(ranked.map((r) => r.rank)).toEqual([1, 2, 2, 4])
  expect(rankTeams(entries, { ...contest, lastAcceptedRule: 'minute' }).map((r) => r.rank)).toEqual(
    [1, 2, 2, 2],
  )
  const diff = [
    { teamId: 'a', cells: [ac(minute), ac(4 * minute)] },
    { teamId: 'b', cells: [ac(2 * minute), ac(3 * minute)] },
  ]
  expect(rankTeams(diff, contest)[0]?.teamId).toBe('b')
  expect(rankTeams(diff, { ...contest, lastAcceptedRule: 'off' }).map((r) => r.rank)).toEqual([
    1, 1,
  ])
})
it('同毫秒部分记录缺少序号时，一血与计罚采用同一顺序', () => {
  const result = scoreContest(contest, [
    { ...run(11, 'WA', 't1', 'w'), sequence: 10 },
    { ...run(11, 'AC', 't1', 'a'), sequence: 9 },
    run(11, 'AC', 't2', 'b'),
  ])
  expect(result.rows.find((r) => r.teamId === 't1')?.cells[0]).toMatchObject({
    wrongAttempts: 1,
    firstToSolve: true,
  })
})
it('开赛和封榜边界左闭右开，封榜格不含结果，封榜前 AC 不再被遮挡', () => {
  const f = 150 * minute
  const data = [
    run(-1),
    run(f - 1, 'WA'),
    run(f),
    run(180 * minute, 'AC', 't2'),
    run(0, 'AC', 't3'),
    run(f + 1, 'WA', 't3'),
  ]
  const board = scoreContest(contest, data, 'frozen')
  expect(board.rows.find((r) => r.teamId === 't1')?.cells[0]).toEqual({
    state: 'hidden',
    problemId: 'T1001',
    pendingCount: 1,
  })
  expect(board.rows.find((r) => r.teamId === 't2')?.cells[0]?.state).toBe('unattempted')
  expect(board.rows[0]?.solved).toBe(1)
  expect(scoreContest(contest, data).rows.find((r) => r.teamId === 't1')?.penaltyMinutes).toBe(170)
})
it('无待揭晓项时立即完成', () => {
  const result = scoreContest(contest, [], 'replay')
  expect(result.replay).toEqual({ step: 0, total: 0 })
  expect(result.status).toBe('final')
  expect(nextReveal(result.rows, new Map())).toBeNull()
})
it('04 场 44 次提交、11 格，按当前排名倒序揭晓，终点等于终榜', async () => {
  const start = await getScoreboard('4', 'replay', 0)
  expect(start.totals.reduce((s, t) => s + t.submissions, 0)).toBe(44)
  expect(start.replay?.total).toBe(11)
  const revealed = new Set<string>()
  let snapshot = start
  for (let i = 1; i <= 11; i++) {
    const bottom = [...snapshot.rows]
      .reverse()
      .find((r) => r.cells.some((c) => c.state === 'hidden'))
    snapshot = await getScoreboard('4', 'replay', i)
    const last = snapshot.replay!.last!
    expect(last.teamId).toBe(bottom!.teamId)
    if (i === 1) expect(last.problemId).toBe('T1003')
    revealed.add(JSON.stringify(last))
  }
  expect(revealed.size).toBe(11)
  const final = await getScoreboard('4', 'public', 0)
  expect(snapshot.rows).toEqual(final.rows)
  expect(snapshot.totals).toEqual(final.totals)
  expect(final.rows.map((r) => [r.teamId, r.solved, r.penaltyMinutes])).toEqual([
    ['t1', 6, 596],
    ['t2', 6, 637],
    ['t3', 5, 436],
    ['t4', 5, 542],
    ['t6', 4, 463],
    ['t5', 3, 212],
  ])
  expect(
    final.rows.flatMap((r) => r.cells).filter((c) => c.state === 'solved' && c.firstToSolve),
  ).toHaveLength(6)
})
it('已结束但未公布的比赛拒绝回放，公开榜仍隐藏结果', async () => {
  const c = await getContest('8')
  vi.useFakeTimers()
  for (const [elapsed, status] of [
    [182, 'frozen'],
    [187, 'resolving'],
  ] as const) {
    vi.setSystemTime(Date.parse(c.startTime) + elapsed * minute)
    expect(await getContest('8')).toMatchObject({ status: 'ended', boardStatus: status })
    for (const mode of ['frozen', 'replay'] as const)
      await expect(getScoreboard('8', mode, 99)).rejects.toMatchObject({ status: 403 })
    const board = await getScoreboard('8', 'public', 0)
    expect(board.status).toBe(status)
    expect(board.rows.some((r) => r.cells.some((cell) => cell.state === 'hidden'))).toBe(true)
  }
  vi.setSystemTime(Date.parse(c.startTime) + 190 * minute)
  expect((await getScoreboard('8', 'public', 0)).status).toBe('final')
})
it('赛前隐藏题目、禁止榜单，赛前及赛后拒绝比赛提交', async () => {
  expect((await getContest('7')).problems).toEqual([])
  await expect(getScoreboard('7', 'public', 0)).rejects.toMatchObject({ status: 403 })
  for (const contestId of ['4', '7', '8'])
    await expect(
      createSubmission({ contestId, problemId: 'T1001', language: 'cpp17', sourceCode: 'x' }),
    ).rejects.toMatchObject({ status: 403 })
})
