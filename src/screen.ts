/**
 * 畫面組版：**純函式**，輸入一個狀態快照、輸出三個容器的字串。
 *
 * 刻意跟 main.ts 的狀態機分開，因為這一層是整支 app 唯一「看得見」的東西：
 * 抽成純函式之後，每個狀態的版面都能在沒有眼鏡、沒有模擬器的情況下確定性地重現
 * （見 tools/preview.ts）。模擬器的計時器會被掛起，靠等時間跑不出 ALERT 這種畫面。
 */

import { center, row, bar, fullRow, mmss, clockText } from './layout'
import { totalSets, estimateSeconds, summarize, type Routine, type Session, type Exercise } from './workout'

export type State = 'IDLE' | 'WORK' | 'REST' | 'HOLD' | 'ALERT' | 'DONE'

export interface View {
  head: string
  /** main 的四個固定槽位：② 永遠是主資訊、④ 永遠是「下一步」 */
  lines: string[]
  foot: string
  /** BIG_DIGITS 模式下要畫成大字的內容 */
  big: string
}

export interface Snapshot {
  state: State
  now: number
  routine: Routine
  session: Session | null
  /** 休息應該結束的牆鐘時刻 */
  restEndsAt: number
  restTotalMs: number
  /** HOLD 時凍結的剩餘毫秒 */
  restLeftMs: number
  /** 提示收斂後仍在累計的超休起點；0 = 沒有 */
  overFrom: number
  /** 已經判定過要不要顯示的提示字；空字串＝不顯示 */
  hint: string
}

/** 進入 1 Hz 夾框閃爍的門檻（秒） */
export const WARN_S = 10
/** 閃爍半週期，刻意等於 1 秒 → 與秒數更新合併成同一次推送 */
export const PULSE_MS = 1_000
/** 超休顯示的級距：10 秒一跳，避免在 WORK 狀態每秒推送 */
export const OVER_STEP_MS = 10_000

function targetText(e: Exercise): string {
  return e.weight > 0 ? `${e.weight} KG  x  ${e.reps}` : `BODYWEIGHT  x  ${e.reps}`
}

function nextUpText(e: Exercise): string {
  return e.weight > 0 ? `${e.name}   ${e.weight} KG x ${e.reps}` : `${e.name}   x ${e.reps}`
}

export function viewFor(s: Snapshot): View {
  const { routine: r, session, now } = s
  const clock = clockText(new Date(now))
  const hintOr = (fallback: string) => (s.hint ? center(s.hint) : fallback)
  const e: Exercise | null = session ? (r.exercises[session.cursor.ex] ?? null) : null
  const setLabel = e && session ? `SET ${session.cursor.set + 1}/${e.sets}` : ''

  if (s.state === 'IDLE' || !session || !e) {
    const est = Math.round(estimateSeconds(r) / 60)
    const canResume = !!session && session.logs.length > 0
    const where = session ? `RESUME AT EX ${session.cursor.ex + 1} SET ${session.cursor.set + 1}` : ''
    return {
      head: row('EVENLIFT', '', clock),
      lines: [
        '',
        center(r.name),
        center(`${r.exercises.length} EX / ${totalSets(r)} SETS / ~${est} MIN`),
        center(canResume ? 'TAP TO RESUME' : 'TAP TO START'),
      ],
      // 時鐘已經在 head 了，foot 不再重複一次
      foot: hintOr(canResume ? where : 'UP DOWN = PICK ROUTINE'),
      big: r.name,
    }
  }

  const statsRow = row(
    `EX ${session.cursor.ex + 1}/${r.exercises.length}`,
    `SETS ${session.logs.length}/${totalSets(r)}`,
    clock,
  )

  if (s.state === 'DONE') {
    const sum = summarize(session, now)
    return {
      head: row('WORKOUT DONE', '', mmss(sum.duration)),
      lines: [
        center(session.routineName),
        center(`${sum.sets} SETS    ${Math.round(sum.volume)} KG`),
        center(`AVG REST ${mmss(sum.avgRest)}`),
        center('TAP = NEW SESSION'),
      ],
      foot: hintOr(''),
      big: `${sum.sets} SETS`,
    }
  }

  if (s.state === 'REST' || s.state === 'HOLD') {
    const held = s.state === 'HOLD'
    const leftMs = held ? s.restLeftMs : Math.max(0, s.restEndsAt - now)
    const secs = Math.ceil(leftMs / 1000)
    const frac = s.restTotalMs > 0 ? leftMs / s.restTotalMs : 0
    // 最後 10 秒：進度條的資訊價值已經歸零（短到看不出變化），換成 1 Hz 夾框，
    // 用「動態」而不是「刻度」把人叫回來。秒數本身不參與閃爍，永遠可讀。
    const warning = !held && secs <= WARN_S
    const flash = warning && Math.floor(now / PULSE_MS) % 2 === 0 ? fullRow() : ''
    return {
      head: row(held ? 'REST HOLD' : 'REST', '', `NEXT ${setLabel}`),
      lines: [
        warning ? flash : '',
        center(held ? `${mmss(leftMs)}  HOLD` : mmss(leftMs)),
        warning ? flash : center(bar(frac)),
        center(nextUpText(e)),
      ],
      foot: hintOr(statsRow),
      big: mmss(leftMs),
    }
  }

  if (s.state === 'ALERT') {
    // 發亮面積從整場最低跳到整場最高：head/foot 整條常亮提供面積，
    // main 內兩條橫列 1 Hz 閃提供動態，中間兩行永遠可讀。
    const flash = Math.floor(now / PULSE_MS) % 2 === 0 ? fullRow() : ''
    return {
      head: fullRow(),
      lines: [flash, center(`>>   GO   ${setLabel}   <<`), center(nextUpText(e)), flash],
      foot: fullRow(),
      big: 'GO',
    }
  }

  // WORK
  const over = s.overFrom
    ? `REST OVER +${mmss(Math.floor((now - s.overFrom) / OVER_STEP_MS) * OVER_STEP_MS)}`
    : ''
  return {
    head: row(e.name, '', setLabel),
    lines: ['', center(targetText(e)), '', center(over)],
    foot: hintOr(statsRow),
    big: targetText(e),
  }
}
