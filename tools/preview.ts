/**
 * 離線版面驗證：把每一個畫面在 Node 裡確定性地渲染出來，並用 pretext
 * 逐行量測像素寬度與折行數。
 *
 * 為什麼需要這支：
 * 1. 模擬器的計時器會被 SDK 的 ShadowTimers 掛起（app 不在前景時），
 *    ALERT 與「最後 10 秒閃爍」這種**由時間驅動**的畫面，靠等是等不到的。
 * 2. 模擬器 v0.7.1 起「即使超出容器也不畫捲軸」，所以**爆版在模擬器上看不出來**。
 *    真機會長出捲軸（那個角落像素點），只能靠這裡的寬度／行數斷言擋掉。
 *
 * 跑法：`npm run check`
 */

import { getTextWidth, measureTextWrap } from '@evenrealities/pretext'
import { INNER_W, SPACE_W, padLines } from '../src/layout'
import { viewFor, MAIN_LINES, type Snapshot, type State } from '../src/screen'
import { normalizeSettings, clampRest, REST_DEFAULT, REST_MIN, REST_MAX } from '../src/settings'
import { t, langFromTag, normalizeLangPref, type Lang } from '../src/i18n'

/** 模擬器 v0.7.1 起限制文字容器 999 bytes */
const BYTE_LIMIT = 999

const T0 = Date.UTC(2026, 7, 8, 10, 21, 0)

function snap(over: Partial<Snapshot> & { state: State }): Snapshot {
  return {
    now: T0,
    restSeconds: 120,
    restEndsAt: 0,
    overFrom: 0,
    lang: 'en',
    ...over,
  }
}

const CASES: Array<[string, Snapshot]> = [
  ['READY 待命', snap({ state: 'READY' })],
  ['READY + 超休（提示沒被理會）', snap({ state: 'READY', overFrom: T0 - 84_000 })],
  ['READY 長休息設定 3:00', snap({ state: 'READY', restSeconds: 180 })],
  ['REST 階段A 剩 1:28', snap({ state: 'REST', restEndsAt: T0 + 88_000 })],
  ['REST 階段A 剩 0:44', snap({ state: 'REST', restEndsAt: T0 + 44_000 })],
  ['REST 階段A 剩 0:11（進條前最後一格）', snap({ state: 'REST', restEndsAt: T0 + 11_000 })],
  ['REST 階段B 剩 0:07 相位亮', snap({ state: 'REST', now: T0, restEndsAt: T0 + 7_000 })],
  ['REST 階段B 剩 0:07 相位暗', snap({ state: 'REST', now: T0 + 1_000, restEndsAt: T0 + 8_000 })],
  ['ALERT 相位亮', snap({ state: 'ALERT', restEndsAt: T0 })],
  ['ALERT 相位暗', snap({ state: 'ALERT', now: T0 + 1_000, restEndsAt: T0 })],
  ['READY 最短休息 0:10', snap({ state: 'READY', restSeconds: REST_MIN })],
  ['REST 最長休息 10:00', snap({ state: 'REST', restSeconds: REST_MAX, restEndsAt: T0 + 600_000 })],
]

const MAX_LINE_PX = INNER_W - SPACE_W
let failures = 0

function checkLine(where: string, line: string) {
  const px = getTextWidth(line)
  const wrapped = measureTextWrap(line, INNER_W).lineCount
  if (wrapped > 1 || px > MAX_LINE_PX) {
    failures++
    console.log(`  !! ${where} 爆版：${px}px / 折 ${wrapped} 行（上限 ${MAX_LINE_PX}px）`)
  }
}

function checkBox(where: string, content: string, maxLines: number) {
  const lines = content.split('\n')
  lines.forEach((l, i) => checkLine(`${where} L${i + 1}`, l))
  const total = lines.reduce((n, l) => n + (l ? measureTextWrap(l, INNER_W).lineCount : 1), 0)
  if (total > maxLines) {
    failures++
    console.log(`  !! ${where} 行數 ${total} > ${maxLines}（真機會長出 LVGL 捲軸）`)
  }
  const bytes = new TextEncoder().encode(content).length
  if (bytes > BYTE_LIMIT) {
    failures++
    console.log(`  !! ${where} ${bytes} bytes > ${BYTE_LIMIT}`)
  }
}

/** 用字元格近似畫出 576px 寬的畫面；真正的判準是上面的像素量測 */
function frame(title: string, head: string, mainBox: string, foot: string) {
  const W = Math.floor(INNER_W / SPACE_W) + 1
  const line = (s: string) => '|' + s.padEnd(W).slice(0, W) + '|'
  console.log(`\n=== ${title} ===`)
  console.log('+' + '-'.repeat(W) + '+')
  console.log(line(head))
  console.log('+' + '-'.repeat(W) + '+')
  const rows = mainBox.split('\n')
  for (let i = 0; i < MAIN_LINES; i++) console.log(line(rows[i] ?? ''))
  console.log('+' + '-'.repeat(W) + '+')
  console.log(line(foot))
  console.log('+' + '-'.repeat(W) + '+')
}

// 兩種語言各跑一遍全部畫面。中文字數少但每字 20px、英文字多但每字 ~14px，
// 兩邊的折行結果不能互相推論 —— 這就是 v0.3.0 唯一有意義的版面驗證。
const LANGS: Lang[] = ['zh', 'en']

for (const lang of LANGS) {
  console.log(`\n########## 語言 ${lang} ##########`)
  for (const [title, s] of CASES) {
    const v = viewFor({ ...s, lang })
    const mainBox = padLines(v.lines, MAIN_LINES)
    frame(`[${lang}] ${title}`, v.head, mainBox, v.foot)
    checkBox(`[${lang}] head`, v.head, 1)
    checkBox(`[${lang}] main`, mainBox, MAIN_LINES)
    checkBox(`[${lang}] foot`, v.foot, 1)
  }
}

console.log(`\n${CASES.length} 個畫面 × ${LANGS.length} 種語言 = ${CASES.length * LANGS.length} 張渲染完成，版面違規 ${failures} 項`)

// ---------- 設定層自我檢查 ----------
//
// companion 的輸入在模擬器上點不到（自動化 API 只能對眼鏡送手勢，沒有 webview 輸入），
// 所以至少把它底下的設定層——正規化與夾範圍——在這裡跑過一遍。

console.log('\n--- 設定層 ---')
let dataFails = 0
function check(name: string, ok: boolean, detail = '') {
  if (!ok) { dataFails++; console.log(`  FAIL  ${name}  ${detail}`) }
  else console.log(`  ok    ${name}${detail ? '  ' + detail : ''}`)
}

check('無設定 → 預設 90 秒', normalizeSettings(null).restSeconds === REST_DEFAULT)
check('無設定 → 語言跟隨系統', normalizeSettings(null).lang === 'auto')
check('舊 v2 設定沒有 lang → auto，休息秒數不動',
  normalizeSettings({ version: 2, restSeconds: 120 }).lang === 'auto'
  && normalizeSettings({ version: 2, restSeconds: 120 }).restSeconds === 120)
check('看不懂的語言值退回 auto', normalizeLangPref('ja') === 'auto' && normalizeLangPref(null) === 'auto')
check('認得的語言值原樣留著', normalizeLangPref('zh') === 'zh' && normalizeLangPref('en') === 'en')
check('版號一律標成 2', normalizeSettings({ restSeconds: 60 }).version === 2)
check('舊 v1 課表格式讀進來 → 退回預設', normalizeSettings({ version: 1, routines: [] }).restSeconds === REST_DEFAULT)
check('太小夾到下限', clampRest(0) === REST_MIN && clampRest(-5) === REST_MIN, String(clampRest(0)))
check('太大夾到上限', clampRest(99999) === REST_MAX, String(clampRest(99999)))
check('非數字退回預設', clampRest('abc') === REST_DEFAULT && clampRest(undefined) === REST_DEFAULT)
check('小數四捨五入', clampRest(90.4) === 90 && clampRest(90.6) === 91)

// ---------- 語言 ----------

console.log('\n--- 語言 ---')

check('zh-TW / zh-Hant-TW / zh 都算中文',
  langFromTag('zh-TW') === 'zh' && langFromTag('zh-Hant-TW') === 'zh' && langFromTag('zh') === 'zh')
check('其他語言一律落到英文', langFromTag('en-US') === 'en' && langFromTag('ja-JP') === 'en')
check('沒有語言標籤 → 交給下一層決定', langFromTag('') === null && langFromTag(undefined) === null)

/**
 * 眼鏡字型缺字是**整行消失**（不是豆腐字），所以推到眼鏡上的每個字元
 * 只允許 ASCII 可見字元與中日韓統一表意文字。全形標點、破折號、箭頭一律擋掉。
 */
const GLASSES_KEYS = ['tapWhenDone', 'go', 'rest', 'restOver'] as const
function unsafeChars(s: string): string[] {
  return [...s].filter(ch => {
    const c = ch.codePointAt(0)!
    return !(c >= 0x20 && c <= 0x7e) && !(c >= 0x4e00 && c <= 0x9fff)
  })
}
for (const lang of LANGS) {
  const strings = t(lang)
  for (const key of GLASSES_KEYS) {
    const bad = unsafeChars(strings[key])
    check(`[${lang}] ${key} 只有 ASCII / 中日韓字`, bad.length === 0,
      bad.length ? `違規字元 ${JSON.stringify(bad)}` : JSON.stringify(strings[key]))
  }
}

// ---------- 狀態機自我檢查 ----------
//
// 三個狀態、一個手勢、兩條時間邊。全部是純計算，不需要 bridge。

console.log('\n--- 狀態機 ---')
const ALERT_MS = 12_000

/** 跟 main.ts 的 catchUp() 同構，用來在 Node 裡驗時間驅動的兩條邊 */
function catchUp(st: { state: State; restEndsAt: number; overFrom: number }, now: number) {
  if (st.state === 'REST' && st.restEndsAt > 0 && now >= st.restEndsAt) st.state = 'ALERT'
  if (st.state === 'ALERT' && now - st.restEndsAt >= ALERT_MS) { st.overFrom = st.restEndsAt; st.state = 'READY' }
  return st
}

const a = catchUp({ state: 'REST', restEndsAt: T0, overFrom: 0 }, T0 + 1)
check('過了 deadline → ALERT', a.state === 'ALERT')

const b = catchUp({ state: 'REST', restEndsAt: T0, overFrom: 0 }, T0 - 1)
check('還沒到 deadline → 留在 REST', b.state === 'REST')

// 心跳被掛起 7 分 19 秒（QA-09 實測的數字）之後的第一次 catchUp
const c = catchUp({ state: 'REST', restEndsAt: T0, overFrom: 0 }, T0 + 439_000)
check('心跳掛起 7:19 後一次補完 REST→ALERT→READY', c.state === 'READY' && c.overFrom === T0)
check('超休從應該結束的那刻起算', Math.round((T0 + 439_000 - c.overFrom) / 1000) === 439)

const d = catchUp({ state: 'ALERT', restEndsAt: T0, overFrom: 0 }, T0 + ALERT_MS - 1)
check('提示未滿 12 秒不收斂', d.state === 'ALERT' && d.overFrom === 0)

console.log(`\n設定層／狀態機檢查 ${dataFails} 項失敗`)
process.exit(failures + dataFails ? 1 : 0)
