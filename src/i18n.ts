/**
 * 兩種語言、一張字串表、一個 `t()`。沒有 i18n 套件 —— 這支 app 的字串總共不到 20 條，
 * 任何一個框架的 runtime 都比字串本身還大，而 `.ehpk` 是要整包上傳的。
 *
 * ⚠️ **眼鏡端字串只能用 ASCII 與中日韓字**：G2 字型缺 emoji 與大部分符號，
 * 缺字是**整個消失**（不是豆腐字），一個 `→` 就會讓整行不見。
 *
 * ⚠️ 兩種語言的**每一行寬度都要各自量過**（`npm run check` 會跑兩遍）。
 * 實測 pretext：ASCII 大寫約 14px、`#` 15px、中日韓字 20px、空白 5px，容器可用寬 555px。
 * 中文字數少但每字寬、英文字多但每字窄，兩邊都不能只換字串就當作排版有效。
 */

export type Lang = 'zh' | 'en'
/** 使用者偏好；`auto` = 跟隨系統 */
export type LangPref = 'auto' | Lang

export const LANG_PREFS = ['auto', 'zh', 'en'] as const

export interface Strings {
  // ---- 眼鏡（只能 ASCII / CJK） ----
  /** READY 主行：唯一的操作提示 */
  tapWhenDone: string
  /** ALERT 主行，含左右箭頭裝飾 */
  go: string
  /** 底列「設定的休息長度」前綴 */
  rest: string
  /** READY 次行「提示沒被理會、超休了多久」前綴 */
  restOver: string

  // ---- 手機端 companion ----
  restBetweenSets: string
  secondsUnit: string
  tapButton: string
  language: string
  langAuto: string
  langZh: string
  langEn: string
  /** 說明段落；只含寫死的 <b>/<br>，不接任何外部輸入 */
  note: string
}

const STRINGS: Record<Lang, Strings> = {
  zh: {
    tapWhenDone: '做完一組 點一下',
    go: '>>   開始   <<',
    rest: '休息',
    restOver: '休息超時',

    restBetweenSets: '組間休息',
    secondsUnit: '秒',
    tapButton: 'TAP',
    language: '語言',
    langAuto: '自動',
    langZh: '中文',
    langEn: 'EN',
    note:
      '眼鏡上只有一個手勢：<b>做完一組 tap 一下</b>，休息倒數就開始。<br>' +
      '倒數到點畫面會亮起來叫你，不理它 12 秒後自己收；想提早上場就再 tap 一下。<br>' +
      '<b>雙擊</b>離開 app。沒有喇叭，所以提示是視覺的：最後 10 秒開始閃，到點整屏亮框。',
  },
  en: {
    tapWhenDone: 'TAP WHEN SET DONE',
    go: '>>   GO   <<',
    rest: 'REST',
    restOver: 'REST OVER',

    restBetweenSets: 'REST BETWEEN SETS',
    secondsUnit: 'sec',
    tapButton: 'TAP',
    language: 'LANGUAGE',
    langAuto: 'AUTO',
    langZh: '中文',
    langEn: 'EN',
    note:
      'One gesture on the glasses: <b>tap when a set is done</b> and the rest countdown starts.<br>' +
      'When the rest is up the display lights up to call you; ignore it and it clears itself after 12 seconds. Tap again to go back early for the next set.<br>' +
      '<b>Double-tap</b> to quit. There is no speaker, so the cue is visual: it flashes for the last 10 seconds, then the whole screen frames up.',
  },
}

export function t(lang: Lang): Strings {
  return STRINGS[lang]
}

export function normalizeLangPref(raw: unknown): LangPref {
  return raw === 'zh' || raw === 'en' ? raw : 'auto'
}

/** BCP-47 標籤 → 支援的語言。`zh` 開頭走中文，其餘一律英文（英文同時也是 fallback） */
export function langFromTag(tag?: string | null): Lang | null {
  if (!tag) return null
  return tag.toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

/**
 * 系統語言。
 *
 * ⚠️ **SDK 沒有 locale API**：`@evenrealities/even_hub_sdk` 0.0.13 的 `index.d.ts` 裡
 * 跟語言沾得上邊的只有 `UserInfo.country`（Even 帳號的國別，不是 UI 語言），
 * `getDeviceInfo()` 只有 model/sn/status。所以只能問 WebView 自己，
 * 也就是手機系統語言（app 是跑在 Even app 的 WebView 裡的網頁）。
 */
export function systemLang(): Lang | null {
  if (typeof navigator === 'undefined') return null
  const tags = navigator.languages?.length ? navigator.languages : [navigator.language]
  for (const tag of tags) {
    const lang = langFromTag(tag)
    if (lang) return lang
  }
  return null
}

/** `?lang=zh` / `?lang=en` 覆寫。給模擬器截圖與 QA 用（手機端點不到 webview 輸入） */
export function queryLang(): Lang | null {
  if (typeof location === 'undefined') return null
  const raw = new URLSearchParams(location.search).get('lang')
  if (raw === 'zh' || raw === 'en') return raw
  return null
}

/** 解析順序：`?lang=` 覆寫 → 手機頁選的偏好 → 系統語言 → 英文 */
export function resolveLang(pref: LangPref): Lang {
  return queryLang() ?? (pref === 'auto' ? systemLang() ?? 'en' : pref)
}
