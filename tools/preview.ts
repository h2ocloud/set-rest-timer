/**
 * 離線版面驗證：把每一個狀態的畫面在 Node 裡確定性地渲染出來，並用 pretext
 * 逐行量測像素寬度與折行數。
 *
 * 為什麼需要這支：
 * 1. 模擬器的計時器會被 SDK 的 ShadowTimers 掛起（app 不在前景時），
 *    ALERT 與「最後 10 秒閃爍」這種**由時間驅動**的畫面，靠等是等不到的。
 * 2. 模擬器 v0.7.1 起「即使超出容器也不畫捲軸」，所以**爆版在模擬器上看不出來**。
 *    真機會長出捲軸（那個角落像素點），只能靠這裡的寬度／行數斷言擋掉。
 *
 * 跑法：
 *   npx esbuild tools/preview.ts --bundle --platform=node --format=esm --outfile=/tmp/preview.mjs
 *   node /tmp/preview.mjs
 */

import { getTextWidth, measureTextWrap } from '@evenrealities/pretext'
import { INNER_W, SPACE_W, padLines } from '../src/layout'
import { viewFor, type Snapshot, type State } from '../src/screen'
import {
  DEFAULT_ROUTINES, newSession, normalizeSettings, nextCursor, prevCursor, totalSets, summarize,
  type Routine, type Session,
} from '../src/workout'

const MAIN_LINES = 4
/** 模擬器 v0.7.1 起限制文字容器 999 bytes */
const BYTE_LIMIT = 999

const routine: Routine = DEFAULT_ROUTINES[0]
const T0 = Date.UTC(2026, 7, 8, 10, 21, 0)

function sessionAt(ex: number, set: number, logs: number, endedAt: number | null = null): Session {
  const s = newSession(routine)
  s.startedAt = T0 - 21 * 60_000
  s.cursor = { ex, set }
  s.endedAt = endedAt
  s.logs = Array.from({ length: logs }, (_, i) => ({
    ex: 0, set: i, reps: 8, weight: 60, at: T0 - (logs - i) * 150_000, restMs: 118_000 + i * 900,
  }))
  return s
}

function snap(over: Partial<Snapshot> & { state: State }): Snapshot {
  return {
    now: T0,
    routine,
    session: sessionAt(0, 2, 2),
    restEndsAt: 0,
    restTotalMs: 0,
    restLeftMs: 0,
    overFrom: 0,
    hint: '',
    ...over,
  }
}

const CASES: Array<[string, Snapshot]> = [
  ['IDLE 冷啟動', snap({ state: 'IDLE', session: null })],
  ['IDLE 可續跑', snap({ state: 'IDLE' })],
  ['WORK', snap({ state: 'WORK' })],
  ['WORK + 進場提示', snap({ state: 'WORK', hint: 'TAP = SET DONE' })],
  ['WORK + 超休', snap({ state: 'WORK', overFrom: T0 - 84_000 })],
  ['REST 階段A 剩 1:28', snap({ state: 'REST', restEndsAt: T0 + 88_000, restTotalMs: 120_000 })],
  ['REST 階段A 剩 0:44', snap({ state: 'REST', restEndsAt: T0 + 44_000, restTotalMs: 120_000 })],
  ['REST 階段B 剩 0:07 相位亮', snap({ state: 'REST', now: T0, restEndsAt: T0 + 7_000, restTotalMs: 120_000 })],
  ['REST 階段B 剩 0:07 相位暗', snap({ state: 'REST', now: T0 + 1_000, restEndsAt: T0 + 8_000, restTotalMs: 120_000 })],
  ['HOLD 暫停', snap({ state: 'HOLD', restLeftMs: 88_000, restTotalMs: 120_000 })],
  ['ALERT 相位亮', snap({ state: 'ALERT', now: T0 })],
  ['ALERT 相位暗', snap({ state: 'ALERT', now: T0 + 1_000 })],
  ['DONE 總結', snap({ state: 'DONE', session: sessionAt(3, 2, 15, T0) })],
  ['自體重動作', snap({
    state: 'WORK',
    session: (() => { const s = sessionAt(2, 0, 9); return s })(),
  })],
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

for (const [title, s] of CASES) {
  const v = viewFor(s)
  const mainBox = padLines(v.lines, MAIN_LINES)
  frame(title, v.head, mainBox, v.foot)
  checkBox('head', v.head, 1)
  checkBox('main', mainBox, MAIN_LINES)
  checkBox('foot', v.foot, 1)
}

console.log(`\n${CASES.length} 個狀態渲染完成，版面違規 ${failures} 項`)

// ---------- 資料層自我檢查 ----------
//
// companion 的編輯 UI 在模擬器上點不到（自動化 API 只能對眼鏡送手勢，沒有 webview 輸入），
// 所以至少把它底下的資料層——正規化、游標推進、統計——在這裡跑過一遍。

console.log('\n--- 資料層 ---')
let dataFails = 0
function check(name: string, ok: boolean, detail = '') {
  if (!ok) { dataFails++; console.log(`  FAIL  ${name}  ${detail}`) }
  else console.log(`  ok    ${name}${detail ? '  ' + detail : ''}`)
}

const fresh = normalizeSettings(null)
check('無設定 → 內建三份課表', fresh.routines.length === 3 && fresh.activeRoutineId === 'push')

const junk = normalizeSettings({
  routines: [{ id: 'x', name: '推 day!!', exercises: [{ name: '臥推 bench-press', sets: 999, reps: -4, weight: 'abc', rest: 99999 }] }],
  activeRoutineId: 'nope',
})
const je = junk.routines[0].exercises[0]
check('壞資料夾到合法範圍', je.sets === 20 && je.reps === 1 && je.weight === 0 && je.rest === 600,
  JSON.stringify(je))
check('非 ASCII 名稱被濾掉', /^[A-Z0-9 +\-/.]+$/.test(je.name) && /^[A-Z0-9 +\-/.]+$/.test(junk.routines[0].name),
  `${junk.routines[0].name} / ${je.name}`)
check('活躍課表 id 不存在時退回第一份', junk.activeRoutineId === 'x')

// 游標走完整份課表，序號要連續且剛好等於總組數
let c: ReturnType<typeof nextCursor> = { ex: 0, set: 0 }
const seen: string[] = []
while (c) { seen.push(`${c.ex}.${c.set}`); c = nextCursor(routine, c) }
check('游標走完整份課表', seen.length === totalSets(routine), `${seen.length} / ${totalSets(routine)}`)
check('游標序號不重複', new Set(seen).size === seen.length)
check('prevCursor 在起點停住', JSON.stringify(prevCursor(routine, { ex: 0, set: 0 })) === '{"ex":0,"set":0}')
check('prevCursor 跨動作往回', JSON.stringify(prevCursor(routine, { ex: 1, set: 0 })) === '{"ex":0,"set":4}')

const done = sessionAt(3, 2, 15, T0)
const sum = summarize(done, T0)
check('總結：組數', sum.sets === 15)
check('總結：訓練量 = Σ 次數×重量', sum.volume === 15 * 8 * 60, String(sum.volume))
check('總結：時長取 endedAt - startedAt', sum.duration === 21 * 60_000, String(sum.duration))
check('總結：平均休息只算有休過的', Math.round(sum.avgRest / 1000) === 124, String(Math.round(sum.avgRest / 1000)))

console.log(`\n資料層檢查 ${dataFails} 項失敗`)
process.exit(failures + dataFails ? 1 : 0)
