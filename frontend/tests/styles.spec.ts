import { expect, it } from 'vitest'
import board from '@/components/contest/board.css?raw'
import base from '@/styles/base.css?raw'
import layout from '@/styles/layout.css?raw'
import tokens from '@/styles/tokens.css?raw'
import hero from '@/components/common/AlpineHero.vue?raw'
import header from '@/components/common/AppHeader.vue?raw'

it.each([551, 550, 549, 376, 375, 374])('移动榜单在 %ipx 的行间距和内边距', (width) => {
  const style = document.createElement('style')
  style.textContent = board
  document.head.append(style)
  try {
    const table = document.createElement('table')
    table.className = 'board'
    const row = table.createTBody().insertRow()
    const rules = Array.from(style.sheet!.cssRules) as CSSMediaRule[]
    const matches = rules
      .filter((rule) => width <= Number(rule.conditionText.match(/(\d+)px/)?.[1]))
      .flatMap((rule) => Array.from(rule.cssRules) as CSSStyleRule[])
      .filter((rule) => row.matches(rule.selectorText))
    const value = (key: string) =>
      matches
        .map((rule) => rule.style.getPropertyValue(key))
        .filter(Boolean)
        .at(-1)
    expect(value('display')).toBe('grid')
    expect(value('gap')).toBe(width > 550 ? '7px 6px' : '7px 4px')
    expect(value('padding-inline')).toBe(width > 550 ? undefined : width > 375 ? '11px' : '8px')
    expect(board).not.toMatch(/\.board tr tr/)
  } finally {
    style.remove()
  }
})

it('顶栏、宽页和标准页的宽度相互独立', () => {
  expect(tokens).toContain('--header-max-width: 1280px')
  expect(tokens).toContain('--content-max-width: 1280px')
  expect(tokens).toContain('--wide-max-width: 1360px')
  expect(header).toContain('var(--header-max-width)')
  expect(layout).toMatch(/\.shell\.wide\s*\{[^}]*var\(--wide-max-width\)/)
  expect(layout + header).not.toContain(':has(')
})
it('基础样式仅对通用按钮设置按压缩放，保留键盘焦点', () => {
  expect(base).toMatch(/\.btn:active,\s*\.icon-btn:active\s*\{\s*transform: scale/)
  expect(base).not.toMatch(/button:active|\.code\s*\{/)
  expect(base).toContain(':focus-visible')
})
it('山景使用独立的深浅色阴影变量', () => {
  expect(hero.match(/--hero-mountain-shadow:/g)).toHaveLength(2)
  expect(hero).not.toMatch(/--shadow:/)
  expect(base).toContain('var(--shadow)')
})

it('封面高度受限，山景按原始比例缩放，手机只指定宽度', () => {
  const [desktop, mobile] = hero.split('@media (max-width: 730px)')
  expect(desktop).toContain('min-height: clamp(340px, 26vw, 460px)')
  expect(desktop).toMatch(
    /\.hero \.alps\s*\{[^}]*height: 100%;[^}]*width: auto;[^}]*aspect-ratio: 1224 \/ 290;/,
  )
  expect(mobile).toMatch(
    /\.hero \.alps\s*\{[^}]*width: var\(--mobile-art-width\);[^}]*height: auto;/,
  )
  const entry = hero.split('@keyframes alpine')[1]!.split('@keyframes')[0]!
  expect(entry).toContain('scale(1.09)')
  expect(entry).not.toMatch(/scale[XY]\(/)
})
