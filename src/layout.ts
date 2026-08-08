/**
 * LVGL 文字排版工具。
 *
 * 文字容器沒有 text-align、沒有垂直對齊、沒有字級，所有版面都得用空白字元自己排。
 * 寬度一律問 `@evenrealities/pretext`（它精確重現 LVGL 的 advance width 與折行），
 * 不要假設等寬 —— 眼鏡字型是比例字型。
 */

import { getTextWidth, measureTextWrap, pxTruncate } from '@evenrealities/pretext'

export const SCREEN_W = 576
export const LINE_H = 27
export const PAD = 8
export const INNER_W = SCREEN_W - 2 * PAD   // 560

export const SPACE_W = getTextWidth(' ')

/**
 * 容器高度：行數 × 27 + 上下 padding + LVGL 內部餘裕。
 * 那個 +4 不留的話會少算一行，內容就被擠到折行 → 右側長出捲軸（那個「角落莫名像素點」）。
 */
export function boxHeight(lines: number, pad = PAD): number {
  return lines * LINE_H + 2 * pad + 4
}

/**
 * 前導空白置中。
 *
 * ⚠️ 置中後的總寬必須留至少一個空白的餘裕：填滿到容器邊會被 LVGL 擠成兩行並長出捲軸。
 */
export function center(line: string, inner = INNER_W): string {
  if (!line) return ''
  const budget = inner - SPACE_W
  const text = fit(line, budget)
  const pad = Math.max(0, Math.floor((budget - getTextWidth(text)) / 2 / SPACE_W))
  return ' '.repeat(pad) + text
}

/** 塞不下就截斷（pretext 會自己加省略號） */
export function fit(line: string, maxPx = INNER_W - SPACE_W): string {
  return getTextWidth(line) <= maxPx ? line : pxTruncate(line, maxPx)
}

/**
 * 一行三段：左靠左、中置中、右靠右。
 * 擠不下時先放棄中段，再擠不下就截掉右段 —— 左段（狀態標題）是最不能丟的。
 */
export function row(left: string, mid: string, right: string, inner = INNER_W): string {
  const budget = inner - SPACE_W
  const lw = getTextWidth(left)
  const rw = getTextWidth(right)
  const mw = getTextWidth(mid)

  // 間隔一律無條件捨去：round 會讓整行多出半個空白寬而擠到容器邊，
  // 實測就是這樣多出 2px 越過安全線的（LVGL 一旦折行，右側就長出捲軸）
  if (mid && lw + mw + rw + SPACE_W * 4 <= budget) {
    const midStart = (budget - mw) / 2
    const g1 = Math.max(1, Math.floor((midStart - lw) / SPACE_W))
    const g2 = Math.max(1, Math.floor((budget - midStart - mw - rw) / SPACE_W))
    const line = left + ' '.repeat(g1) + mid + ' '.repeat(g2) + right
    if (getTextWidth(line) <= budget && measureTextWrap(line, inner).lineCount === 1) return line
  }
  if (lw + rw + SPACE_W * 2 <= budget) {
    const gap = Math.max(1, Math.floor((budget - lw - rw) / SPACE_W))
    const line = left + ' '.repeat(gap) + right
    if (getTextWidth(line) <= budget && measureTextWrap(line, inner).lineCount === 1) return line
  }
  return fit(left + (right ? ' ' + right : ''), budget)
}

// ---------- 亮度／面積：進度條與全寬橫列 ----------

/** 進度條只用一種字元，長度才能精確計算；混用不同寬度的字元會讓條長隨進度抖動 */
const UNIT = '#'
const UNIT_W = getTextWidth(UNIT)

/** 一整條 `#` 塞得下幾個字元 */
export const BAR_MAX = Math.max(1, Math.floor((INNER_W - SPACE_W) / UNIT_W))

/** 全寬橫列：整條亮起來，用來製造發亮面積（ALERT 與最後 10 秒的閃爍） */
export function fullRow(): string {
  return UNIT.repeat(BAR_MAX)
}

/**
 * 進度條。`fraction` = 剩餘比例 1→0，所以條是**縮短**的：
 * 語意直覺（長度＝剩下多久）、餘光可讀，而且讓倒數到點時的亮度落差最大。
 */
export function bar(fraction: number): string {
  const f = Math.min(1, Math.max(0, fraction))
  const n = Math.round(f * BAR_MAX)
  return n > 0 ? UNIT.repeat(n) : ''
}

/**
 * 補滿到固定行數。
 *
 * main 永遠是 3 行、槽位固定：第 1 行只放閃爍橫列、第 2 行永遠是主資訊、第 3 行是次要資訊。
 * 內容行數一變整塊就上下跳，戴著看的時候眼睛得反覆重新對焦（EvenVocab 的教訓）。
 */
export function padLines(lines: string[], total: number): string {
  const out = lines.slice(0, total)
  // 中間的空行一定要留（那是槽位）；尾端的空行不影響上面各行的 y，省下來不送
  let end = out.length
  while (end > 0 && out[end - 1] === '') end--
  return out.slice(0, end).join('\n')
}

// ---------- 時間格式 ----------

/** `m:ss`；超過一小時給 `h:mm:ss` */
export function mmss(ms: number): string {
  const t = Math.max(0, Math.round(ms / 1000))
  const s = t % 60
  const m = Math.floor(t / 60) % 60
  const h = Math.floor(t / 3600)
  const two = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`
}

/** 右下角時鐘，只到分鐘 —— 會動的東西會偷走本來要給倒數的注意力 */
export function clockText(d = new Date()): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
