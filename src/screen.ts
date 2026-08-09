/**
 * 畫面組版：**純函式**，輸入一個狀態快照、輸出三個容器的字串。
 *
 * 抽成純函式的理由沒變：這是整支 app 唯一「看得見」的東西，
 * 抽出來之後每個畫面都能在沒有眼鏡、沒有模擬器的情況下確定性地重現（tools/preview.ts）。
 * 模擬器的計時器會被掛起，ALERT 這種由時間驅動的畫面靠等是等不到的。
 *
 * v0.2.0 從六個狀態塌成三個，main 從四行縮成三行。槽位語意固定：
 *   ① 只放閃爍橫列（平靜時空著）
 *   ② 「現在該做什麼」——倒數秒數 / GO / TAP WHEN SET DONE
 *   ③ 次要資訊——進度條 / 閃爍橫列 / 超休
 */

import { center, row, bar, fullRow, mmss, clockText } from './layout'
import { t, type Lang } from './i18n'

export type State = 'READY' | 'REST' | 'ALERT'

export interface View {
  head: string
  /** main 的三個固定槽位 */
  lines: string[]
  foot: string
}

export interface Snapshot {
  state: State
  now: number
  /** 設定的休息長度（秒） */
  restSeconds: number
  /** 休息應該結束的牆鐘時刻 */
  restEndsAt: number
  /** 超休起算時刻（＝被忽略掉的那個 restEndsAt）；0 = 沒有超休 */
  overFrom: number
  /** 顯示語言。放進快照而不是讀全域，畫面才留得住「同一輸入必得同一輸出」 */
  lang: Lang
}

/** main 的固定行數 */
export const MAIN_LINES = 3
/** 進入 1 Hz 閃爍的門檻（秒） */
export const WARN_S = 10
/** 閃爍半週期，刻意等於 1 秒 → 與秒數更新合併成同一次推送 */
export const PULSE_MS = 1_000
/** 超休顯示的級距：10 秒一跳，避免在 READY 狀態每秒推送 */
export const OVER_STEP_MS = 10_000

/** 相位：偶數秒亮、奇數秒暗。跟秒數用同一個推導，兩者才會合併成一次推送 */
function lit(now: number): boolean {
  return Math.floor(now / PULSE_MS) % 2 === 0
}

export function viewFor(s: Snapshot): View {
  const L = t(s.lang)
  const clock = clockText(new Date(s.now))
  const restRow = row(`${L.rest} ${mmss(s.restSeconds * 1000)}`, '', clock)

  if (s.state === 'ALERT') {
    // 發亮面積從整場最低跳到整場最高：head/foot 整條常亮提供面積，
    // main 的 ①③ 兩條橫列 1 Hz 閃提供動態，② 的 GO 永遠可讀。
    const flash = lit(s.now) ? fullRow() : ''
    return {
      head: fullRow(),
      lines: [flash, center(L.go), flash],
      foot: fullRow(),
    }
  }

  if (s.state === 'REST') {
    const leftMs = Math.max(0, s.restEndsAt - s.now)
    const total = s.restSeconds * 1000
    // 最後 10 秒：進度條短到看不出變化，資訊價值歸零 → 換成 1 Hz 夾框，
    // 用「動態」而不是「刻度」把人叫回來。秒數本身不參與閃爍，永遠可讀。
    const warning = Math.ceil(leftMs / 1000) <= WARN_S
    const flash = warning && lit(s.now) ? fullRow() : ''
    return {
      head: '',
      lines: [
        warning ? flash : '',
        center(mmss(leftMs)),
        warning ? flash : center(bar(total > 0 ? leftMs / total : 0)),
      ],
      foot: restRow,
    }
  }

  // READY
  const over = s.overFrom
    ? `${L.restOver} +${mmss(Math.floor((s.now - s.overFrom) / OVER_STEP_MS) * OVER_STEP_MS)}`
    : ''
  return {
    head: '',
    lines: ['', center(L.tapWhenDone), center(over)],
    foot: restRow,
  }
}
