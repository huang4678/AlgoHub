import { it, expect } from 'vitest'
import { getProblems, getProblemRounds, getBankMeta } from '@/api/problems'
import { parseFilters, encodeFilters } from '@/composables/useProblemFilters'
import { matchesLevel } from '@/utils/bank'
it('五个分库计数和三类难度口径', async () => {
  const { counts } = await getBankMeta()
  expect(counts).toEqual({ all: 101, cf: 49, atc: 40, luogu: 6, local: 6 })
  const none = await getProblems({ level: 'none' })
  expect(none.total).toBe(6)
  expect(none.items.every((p) => p.source === 'luogu')).toBe(true)
  for (const k of ['points', 'rating', 'difficulty']) {
    expect(matchesLevel({ ...none.items[0]!, [k]: 0 }, 'none')).toBe(false)
  }
  expect((await getProblems({ level: 'points' })).total).toBe(40)
  const first = await getProblems({ sort: 'points', order: 'desc' })
  expect(first.items[0]!.points).toBeGreaterThanOrEqual(first.items[1]!.points!)
  expect((await getProblems({ level: 'estimated' })).total).toBe(0)
})
it.each(['ABC', 'ARC', 'AGC'])('%s 的表头由系列确定，与搜索及分页无关', async (group) => {
  for (const q of ['', '不存在的题目']) {
    const data = await getProblemRounds({ source: 'atc', group, q })
    expect(data.columns.join('')).toBe(group === 'ABC' ? 'ABCDEFG' : 'ABCDEF')
    if (q) expect(data.items).toHaveLength(0)
  }
})
it('Div.4 链接按整场分页，D1 和 D2 在同一列', async () => {
  const query = { view: 'matrix', group: 'Div.4' }
  const filters = parseFilters('cf', query)
  expect(encodeFilters('cf', filters)).toEqual(query)
  const page = await getProblemRounds({ ...filters, pageSize: 1, page: 2 })
  expect(page.total).toBe(2)
  expect(page.items[0]!.problems.length).toBeGreaterThan(3)
  const d = await getProblemRounds({ source: 'cf', group: 'Div.1' })
  expect(d.columns.filter((c) => c.startsWith('D'))).toEqual(['D'])
  expect(d.items[0]!.problems.filter((p) => p.round!.slot.startsWith('D'))).toHaveLength(2)
})
it('非法 URL 参数回退且不带入其他系列', () => {
  expect(
    encodeFilters(
      'atc',
      parseFilters('atc', {
        group: 'Div.4',
        page: '-1',
        view: 'bad',
        sort: 'points',
        status: ['solved'],
        level: 'oops',
      }),
    ),
  ).toEqual({ view: 'matrix' })
  const query = {
    q: '二分',
    page: '2',
    sort: 'rating',
    order: 'desc',
    source: 'local',
    level: 'base',
    status: 'solved',
    favorite: '1',
    tag: '二分',
  }
  expect(encodeFilters('all', parseFilters('all', query))).toEqual(query)
})
