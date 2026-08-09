/**
 * 設定層。**眼鏡上的行為只由一個值決定：休息幾秒**；另外存一個語言偏好（不影響行為，只影響字）。
 *
 * v0.1.0 這裡是課表資料層（動作／組數／次數／重量 + 場次紀錄 + 游標推進 + 統計）。
 * v0.2.0 全部砍掉，理由見 docs/SA.md §5：那些欄位沒有一個會改變眼鏡上的行為，
 * 它們只是被顯示出來而已，而顯示它們的代價是每次進健身房前都要先維護一份課表。
 *
 * `bridge.setLocalStorage` 只吃字串 → 走 JSON.stringify。
 * SDK KV 為主（Even app 內保證可用），瀏覽器 localStorage 為備援（桌面模擬器只有這層）。
 */

import { normalizeLangPref, type LangPref } from './i18n'

export interface Settings {
  /**
   * 資料結構版號。v1 是舊的課表格式，不相容也不遷移（見 SA.md §5.3）。
   *
   * v0.3.0 加的 `lang` 是**純附加欄位**，所以版號留在 2、key 也不換：
   * 舊資料讀進來缺 `lang` → 退回 `auto`；萬一被舊版讀到，多出來的欄位會被忽略。
   * 兩個方向都相容的變更，不值得逼使用者的休息秒數回到預設值。
   */
  version: 2
  /** 組間休息秒數 */
  restSeconds: number
  /** 介面語言偏好；`auto` = 跟隨系統 */
  lang: LangPref
}

/** 手機頁一排按鈕。涵蓋一般肌肥大到大重量的常見區間 */
export const REST_PRESETS = [45, 60, 90, 120, 180] as const

/** 下限不是 0：0 秒的倒數等於「按下去就立刻叫你」，那是壞掉不是設定 */
export const REST_MIN = 10
export const REST_MAX = 600
export const REST_DEFAULT = 90

export function clampRest(n: unknown): number {
  const v = Math.round(Number(n))
  if (!Number.isFinite(v)) return REST_DEFAULT
  return Math.min(REST_MAX, Math.max(REST_MIN, v))
}

/** 壞資料絕不能把 app 打死在白畫面：看不懂就退回預設值 */
export function normalizeSettings(raw: any): Settings {
  return { version: 2, restSeconds: clampRest(raw?.restSeconds), lang: normalizeLangPref(raw?.lang) }
}

// ---------- 持久化 ----------

/** 只吃字串的 KV，形狀跟 SDK bridge 一致 */
export interface Kv {
  setLocalStorage(key: string, value: string): Promise<boolean>
  getLocalStorage(key: string): Promise<string>
}

const SETTINGS_KEY = 'evenlift.settings.v2'

export async function loadSettings(kv: Kv): Promise<Settings> {
  let raw = ''
  try {
    raw = (await kv.getLocalStorage(SETTINGS_KEY)) ?? ''
  } catch {
    raw = ''
  }
  if (!raw) {
    try {
      raw = localStorage.getItem(SETTINGS_KEY) ?? ''
    } catch {
      raw = ''
    }
  }
  if (!raw) return normalizeSettings(null)
  try {
    return normalizeSettings(JSON.parse(raw))
  } catch {
    return normalizeSettings(null)
  }
}

export async function saveSettings(kv: Kv, s: Settings): Promise<void> {
  const value = JSON.stringify(s)
  try {
    await kv.setLocalStorage(SETTINGS_KEY, value)
  } catch {
    /* SDK 不可用（桌面瀏覽器）就只留下面那份 */
  }
  try {
    localStorage.setItem(SETTINGS_KEY, value)
  } catch {
    /* 配額滿了也不該讓訓練中斷 */
  }
}
