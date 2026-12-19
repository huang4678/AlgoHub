import { it, expect, vi, afterEach, beforeEach } from 'vitest'
import { effectScope, nextTick } from 'vue'
import type { ScoreboardSnapshot } from '@/types/contest'
import * as api from '@/api/contests'
import { ApiError } from '@/api/client'
import { useScoreboard } from '@/composables/useScoreboard'
let scope = effectScope()
function snapshot(step: number, total = 3): ScoreboardSnapshot {
  return {
    contestId: '4',
    status: step === total ? 'final' : 'resolving',
    totals: Array.from({ length: total }, (_, i) => ({
      problemId: 'p' + i,
      submissions: 1,
      solved: 0,
    })),
    rows: [
      {
        teamId: 'a',
        rank: 1,
        solved: 0,
        penaltyMinutes: 0,
        cells: Array.from({ length: total }, (_, i) =>
          i >= step
            ? { problemId: 'p' + i, state: 'hidden', pendingCount: 1 }
            : { problemId: 'p' + i, state: 'attempted', attempts: 1, wrongAttempts: 1 },
        ),
      },
    ],
    replay: { step, total, last: step ? { teamId: 'a', problemId: 'p' + (step - 1) } : undefined },
  }
}
function setup(total = 3) {
  const spy = vi
    .spyOn(api, 'getScoreboard')
    .mockImplementation(async (_id, _mode, step) => snapshot(step, total))
  const board = scope.run(() => useScoreboard('4', 'replay', false))!
  return { spy, board }
}
beforeEach(() => {
  vi.useFakeTimers()
  scope = effectScope()
})
afterEach(() => {
  scope.stop()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
it.each([true, false])(
  '自动揭晓最后一步立即完成，不遗留定时器，减少动态效果=%s',
  async (reduced) => {
    vi.stubGlobal('matchMedia', () => ({ matches: reduced }))
    const { spy, board } = setup()
    await vi.advanceTimersByTimeAsync(0)
    expect(board.state.value).toBe('idle')
    board.toggle()
    await vi.advanceTimersByTimeAsync(reduced ? 2999 : 3749)
    expect(board.complete.value).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(board.state.value).toBe('completed')
    expect(board.board.value?.replay?.step).toBe(3)
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(9000)
    expect(spy).toHaveBeenCalledTimes(4)
    board.reset()
    expect(board.state.value).toBe('idle')
    expect(board.board.value?.replay?.step).toBe(0)
  },
)
it('最后一格上升时在换位结束后立即完成，不再等待缓冲或触发下一步', async () => {
  const initial = snapshot(0, 1),
    final = snapshot(1, 1)
  initial.rows[0]!.rank = 2
  initial.rows.unshift({
    teamId: 'b',
    rank: 1,
    solved: 0,
    penaltyMinutes: 0,
    cells: [{ problemId: 'p0', state: 'unattempted' }],
  })
  final.rows[0] = {
    teamId: 'a',
    rank: 1,
    solved: 1,
    penaltyMinutes: 1,
    cells: [
      {
        problemId: 'p0',
        state: 'solved',
        acceptedAtMs: 60000,
        wrongAttempts: 0,
        firstToSolve: true,
      },
    ],
  }
  final.rows.push({ ...initial.rows[0]!, rank: 2 })
  final.totals[0]!.solved = 1
  const spy = vi
    .spyOn(api, 'getScoreboard')
    .mockResolvedValueOnce(initial)
    .mockResolvedValueOnce(final)
  const board = scope.run(() => useScoreboard('4', 'replay', false))!
  await vi.advanceTimersByTimeAsync(0)
  board.toggle()
  await vi.advanceTimersByTimeAsync(450)
  expect(board.board.value).toBe(initial)
  expect(initial.rows[1]?.cells[0]?.state).toBe('hidden')
  expect(board.displayBoard.value?.rows[1]?.cells[0]?.state).toBe('solved')
  await vi.advanceTimersByTimeAsync(600)
  expect(board.stage.value).toBe('moving')
  expect(board.displayBoard.value?.rows[0]?.teamId).toBe('a')
  expect(board.board.value).toBe(initial)
  await vi.advanceTimersByTimeAsync(749)
  expect(board.complete.value).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  expect(board.complete.value).toBe(true)
  expect(board.board.value).toBe(final)
  expect(vi.getTimerCount()).toBe(0)
  expect(spy).toHaveBeenCalledTimes(2)
})
it('无待揭晓格不调度，重置仍是已完成', async () => {
  const { board, spy } = setup(0)
  await vi.advanceTimersByTimeAsync(0)
  board.toggle()
  board.reset()
  expect(board.state.value).toBe('completed')
  expect(vi.getTimerCount()).toBe(0)
  expect(spy).toHaveBeenCalledTimes(1)
})
it.each([0.5, 1, 1.5, 2])('无换位时按 %s 倍速揭晓，逐阶段验证边界', async (speed) => {
  const { board, spy } = setup()
  await vi.advanceTimersByTimeAsync(0)
  board.speed.value = speed
  board.toggle()
  await vi.advanceTimersByTimeAsync(0)
  expect(board.stage.value).toBe('focus')
  expect(board.displayBoard.value?.rows[0]?.cells[0]?.state).toBe('hidden')
  await vi.advanceTimersByTimeAsync(Math.floor(450 / speed))
  expect(board.stage.value).toBe('revealed')
  expect(board.displayBoard.value?.rows[0]?.cells[0]?.state).toBe('attempted')
  expect(board.board.value?.replay?.step).toBe(0)
  await vi.advanceTimersByTimeAsync(Math.floor(600 / speed))
  expect(board.stage.value).toBe('settled')
  expect(board.board.value?.replay?.step).toBe(1)
  await vi.advanceTimersByTimeAsync(Math.floor(300 / speed) - 1)
  expect(spy).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(1)
  expect(spy).toHaveBeenCalledTimes(3)
})
it('倍速修改从下一阶段生效，不重复调度', async () => {
  const { board, spy } = setup()
  await vi.advanceTimersByTimeAsync(0)
  board.toggle()
  await vi.advanceTimersByTimeAsync(300)
  board.speed.value = 2
  await nextTick()
  expect(board.animationStyle.value['--focus-time']).toBe('450ms')
  await vi.advanceTimersByTimeAsync(149)
  expect(board.stage.value).toBe('focus')
  await vi.advanceTimersByTimeAsync(1)
  expect(board.stage.value).toBe('revealed')
  expect(board.animationStyle.value['--reveal-time']).toBe('300ms')
  board.advance()
  await vi.advanceTimersByTimeAsync(449)
  expect(spy).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(1)
  expect(spy).toHaveBeenCalledTimes(3)
  expect(vi.getTimerCount()).toBe(1)
})
it.each([100, 800, 1150])('第 %s ms 暂停，完成当前格且不再调度，继续从下一格开始', async (time) => {
  const { board, spy } = setup()
  await vi.advanceTimersByTimeAsync(0)
  board.toggle()
  await vi.advanceTimersByTimeAsync(time)
  board.toggle()
  expect(board.pausePending.value).toBe(time < 1050)
  await vi.advanceTimersByTimeAsync(5000)
  expect(board.state.value).toBe('paused')
  expect(board.board.value?.replay?.step).toBe(1)
  expect(spy).toHaveBeenCalledTimes(2)
  expect(vi.getTimerCount()).toBe(0)
  board.advance()
  board.advance()
  await vi.advanceTimersByTimeAsync(1050)
  expect(spy).toHaveBeenCalledTimes(3)
  expect(board.board.value?.replay?.step).toBe(2)
})
it.each([100, 800, 1150])('第 %s ms 重置清除阶段计时器和展示副本', async (time) => {
  const { board, spy } = setup()
  await vi.advanceTimersByTimeAsync(0)
  const original = board.board.value
  board.toggle()
  await vi.advanceTimersByTimeAsync(time)
  board.reset()
  expect(vi.getTimerCount()).toBe(0)
  await vi.advanceTimersByTimeAsync(10000)
  expect(board.board.value).toBe(original)
  expect(board.displayBoard.value).toBe(original)
  expect(board.stage.value).toBe('idle')
  expect(board.target.value).toBeUndefined()
  expect(spy).toHaveBeenCalledTimes(2)
})
it('动画期间卸载不会继续揭晓', async () => {
  const { board, spy } = setup()
  await vi.advanceTimersByTimeAsync(0)
  board.toggle()
  await vi.advanceTimersByTimeAsync(451)
  scope.stop()
  expect(vi.getTimerCount()).toBe(0)
  await vi.advanceTimersByTimeAsync(6000)
  expect(spy).toHaveBeenCalledTimes(2)
  expect(board.board.value?.replay?.step).toBe(0)
})
it('重置与卸载取消在途请求，忽略迟到响应', async () => {
  const { board, spy } = setup()
  await vi.advanceTimersByTimeAsync(0)
  let resolve!: (data: ScoreboardSnapshot) => void
  spy.mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done
      }),
  )
  board.toggle()
  board.reset()
  expect(spy.mock.lastCall?.[3]?.aborted).toBe(true)
  resolve(snapshot(1))
  await vi.advanceTimersByTimeAsync(0)
  expect(board.board.value?.replay?.step).toBe(0)
  board.toggle()
  scope.stop()
  expect(spy.mock.lastCall?.[3]?.aborted).toBe(true)
  resolve(snapshot(1))
  await vi.advanceTimersByTimeAsync(0)
  expect(vi.getTimerCount()).toBe(0)
})
it('403 清空回放并停止重试，网络错误可重试', async () => {
  const { board, spy } = setup()
  await vi.advanceTimersByTimeAsync(0)
  spy.mockRejectedValueOnce(new Error('network')).mockRejectedValueOnce(new ApiError(403))
  board.toggle()
  await vi.advanceTimersByTimeAsync(0)
  expect(board.failed.value).toBe(true)
  await board.retry()
  expect(board.forbidden.value).toBe(true)
  expect(board.board.value).toBeUndefined()
  expect(vi.getTimerCount()).toBe(0)
})
it('空格启停、左右键单步，排除表单、编辑区和弹窗', async () => {
  const { board, spy } = setup()
  await vi.advanceTimersByTimeAsync(0)
  const key = (key: string, target: EventTarget = window) =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  for (const tag of ['input', 'textarea', 'button', 'a', 'select', 'div']) {
    const field = document.body.appendChild(document.createElement(tag))
    if (tag === 'div') field.className = 'cm-editor'
    key(' ', field)
    key('ArrowRight', field)
    field.remove()
  }
  const dialog = document.body.appendChild(document.createElement('dialog'))
  dialog.open = true
  key(' ')
  dialog.remove()
  expect(spy).toHaveBeenCalledTimes(1)
  key('ArrowRight')
  await vi.advanceTimersByTimeAsync(450)
  key('ArrowRight')
  key('ArrowLeft')
  expect(spy).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(600)
  expect(board.board.value?.replay?.step).toBe(1)
  key('ArrowLeft')
  expect(board.board.value?.replay?.step).toBe(0)
  key(' ')
  await vi.advanceTimersByTimeAsync(0)
  expect(board.playing.value).toBe(true)
  key(' ')
  expect(board.pausePending.value).toBe(true)
  await vi.advanceTimersByTimeAsync(1050)
  expect(board.state.value).toBe('paused')
})
