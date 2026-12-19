import { it, expect } from 'vitest'
import { renderStatement } from '@/utils/markdown'
import { getProblemDetail } from '@/api/problems'
import { statements } from '@/api/mock/data/statements'

function reference(id: string, input: string) {
  const a = input.split(/\s+/).map(Number)
  const read = () => a.shift()!
  const n = read()
  const answers: string[] = []
  switch (id) {
    case 'T1001': {
      const q = read(),
        v = a.splice(0, n)
      for (let i = 0; i < q; i++)
        answers.push(String(v.slice(read() - 1, read()).reduce((s, x) => s + x, 0)))
      break
    }
    case 'T1002': {
      const weights = a.splice(0, n)
      let best = 0
      for (let mask = 0; mask < 1 << n; mask++) {
        const on = (x: number) => (mask >> (x - 1)) & 1
        if (a.some((u, i) => i % 2 === 0 && on(u) && on(a[i + 1]!))) continue
        best = Math.max(
          best,
          weights.reduce((sum, x, i) => sum + on(i + 1) * x, 0),
        )
      }
      return String(best)
    }
    case 'T1003': {
      const [, q, ...data] = input.split(/\s+/).map(BigInt)
      const marked = data.splice(0, n)
      expect(data.length).toBe(Number(q))
      for (let k of data) {
        for (const x of marked) if (x <= k) k++
        answers.push(String(k))
      }
      break
    }
    case 'T1004': {
      const units = new Set<string>()
      while (a.length) {
        const x = read(),
          y = read(),
          r = read(),
          t = read()
        for (let i = x; i < r; i++) for (let j = y; j < t; j++) units.add(i + ',' + j)
      }
      return String(units.size)
    }
    case 'T1005': {
      const m = read()
      let best = Infinity
      for (let discount = -1; discount < m; discount++) {
        const d = Array<number>(n + 1).fill(Infinity)
        d[1] = 0
        for (let step = 1; step < n; step++)
          for (let i = 0; i < m; i++) {
            const u = a[i * 3]!,
              v = a[i * 3 + 1]!,
              w = a[i * 3 + 2]!
            d[v] = Math.min(d[v]!, d[u]! + (discount === i ? Math.floor(w / 2) : w))
          }
        best = Math.min(best, d[n]!)
      }
      return String(Number.isFinite(best) ? best : -1)
    }
    case 'T1006': {
      const q = read()
      let labels = Array.from({ length: n + 1 }, (_, i) => i)
      for (let i = 0; i < q; i++) {
        const t = read(),
          u = labels[read()]!,
          v = labels[read()]!
        if (t === 1) labels = labels.map((x) => (x === u ? v : x))
        else answers.push(u === v ? 'YES' : 'NO')
      }
      break
    }
    default:
      throw Error(id)
  }
  return answers.join('\n')
}
it.each(Object.keys(statements))('%s 的样例逐组核算，公式可排版', async (id) => {
  const p = await getProblemDetail(id)
  expect(p.samples.length).toBeGreaterThanOrEqual(2)
  for (const { input, output } of p.samples) expect(reference(id, input)).toBe(output)
  for (const raw of [p.statementMd, p.inputFormatMd, p.outputFormatMd, p.hintMd!]) {
    const html = renderStatement(raw)
    expect(html).not.toContain('katex-error')
    if (raw.includes('$')) expect(html).toContain('class="katex"')
  }
})
it('清洗保持公式、数学无障碍信息和代码文本，阻断事件及可执行链接', () => {
  const raw = String.raw`$1 \le n \le 2\times 10^5$

<img src=x onerror=alert(1)> [link](javascript:alert(1))

    if(x < y) x++;

$\href{javascript:alert(1)}{click}$`
  const doc = new DOMParser().parseFromString(renderStatement(raw), 'text/html')
  expect(doc.querySelector('.katex-html')).toBeTruthy()
  expect(doc.querySelector('.katex-mathml math')).toBeTruthy()
  expect(doc.querySelector('pre code')?.textContent).toContain('x < y')
  expect(doc.querySelector('img,script,[onerror],a[href^="javascript:"]')).toBeNull()
})

it('题面表格使用独立滚动容器，同时保留有序列表、引用和行内代码', () => {
  const html = renderStatement(
    '| 约束 | 含义 |\n|---|---|\n| n | 长度 |\n\n1. 第一项\n\n> 输入 `n`',
  )
  const doc = new DOMParser().parseFromString(html, 'text/html')
  expect(doc.querySelector('.statement-table > table td')?.textContent).toBe('n')
  expect(doc.querySelector('ol li')?.textContent).toBe('第一项')
  expect(doc.querySelector('blockquote code')?.textContent).toBe('n')
})
it('题面配图只接受 HTTPS 或站内根路径，阻止协议相对地址和内嵌数据', () => {
  const raw = [
    '/static/graph.png',
    'https://images.example.org/a.jpg',
    'http://images.example.org/a.jpg',
    '//elsewhere.test/a',
    'data:image/png;base64,iVBORw0KGgo=',
    'javascript:alert(1)',
    'https://user:secret@images.example.org/x',
    'relative.png',
  ]
    .map((src) => '![示意图](' + src + ')')
    .join('\n\n')
  const doc = new DOMParser().parseFromString(renderStatement(raw), 'text/html')
  expect([...doc.images].map((i) => i.getAttribute('src'))).toEqual([
    '/static/graph.png',
    'https://images.example.org/a.jpg',
  ])
  for (const image of doc.images) {
    expect(image.alt).toBe('示意图')
    expect(image.getAttribute('referrerpolicy')).toBe('no-referrer')
    expect(image.getAttribute('loading')).toBe('lazy')
  }
})
