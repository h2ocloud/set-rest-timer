/**
 * 手機端 companion。
 *
 * v0.1.0 這裡是一整套課表編輯器（分頁、表格、動作增刪、四個數字欄位）。
 * v0.2.0 全部砍掉，只剩**休息幾秒**一個設定 —— 因為眼鏡上也只剩這一件事在跑。
 * v0.3.0 多了一個語言選擇；它不改變任何行為，只決定眼鏡與這一頁顯示哪一種字。
 *
 * 視覺沿用點陣終端風（系統等寬字型、不外連 CDN、方角細線磷光綠）：
 * 手機頁是「控制台」、眼鏡是「顯示器」，兩邊看起來要像同一個東西。
 */

import { REST_PRESETS, REST_MIN, REST_MAX, clampRest, type Settings } from './settings'
import { t, LANG_PREFS, type Lang, type LangPref } from './i18n'
import type { View, State } from './screen'
import { mmss } from './layout'

export interface CompanionActions {
  tap(): void
  setRest(seconds: number): void
  setLang(pref: LangPref): void
}

/**
 * 整頁重建（而不是逐個節點改字）。
 * 語言一年切不到一次，為它維護一份「哪個節點對應哪條字串」的對照表不划算；
 * 重建的代價是輸入框失焦，而切語言本來就不會發生在打字的中途。
 */
export function mountCompanion(
  root: HTMLElement,
  lang: Lang,
  actions: CompanionActions,
): (v: View, state: State, settings: Settings) => void {
  const L = t(lang)
  const langText: Record<LangPref, string> = { auto: L.langAuto, zh: L.langZh, en: L.langEn }

  root.innerHTML = `
    <main class="term">
      <div class="row">
        <span class="brand">SET REST TIMER</span>
        <span id="restnow" class="dim"></span>
      </div>

      <div class="card">
        <div class="label">${L.restBetweenSets}</div>
        <div id="presets" class="presets"></div>
        <div class="custom">
          <input id="restinput" class="inp" type="number" inputmode="numeric"
                 min="${REST_MIN}" max="${REST_MAX}" step="5" />
          <span class="dim">${L.secondsUnit}</span>
        </div>
      </div>

      <button id="c-tap" class="btn">${L.tapButton}</button>

      <section class="stage">
        <div id="statebadge" class="badge"></div>
        <pre id="mirror" class="mirror"></pre>
      </section>

      <div class="card">
        <div class="label">${L.language}</div>
        <div id="langs" class="langs"></div>
      </div>

      <p class="note">${L.note}</p>
    </main>
  `

  const presetsEl = root.querySelector<HTMLDivElement>('#presets')!
  const langsEl = root.querySelector<HTMLDivElement>('#langs')!
  const inputEl = root.querySelector<HTMLInputElement>('#restinput')!
  const mirrorEl = root.querySelector<HTMLPreElement>('#mirror')!
  const restNowEl = root.querySelector<HTMLSpanElement>('#restnow')!
  const badgeEl = root.querySelector<HTMLDivElement>('#statebadge')!

  root.querySelector('#c-tap')!.addEventListener('click', () => actions.tap())

  const buttons = REST_PRESETS.map(sec => {
    const b = document.createElement('button')
    b.className = 'preset'
    b.dataset.sec = String(sec)
    b.textContent = mmss(sec * 1000)
    b.addEventListener('click', () => actions.setRest(sec))
    presetsEl.appendChild(b)
    return b
  })

  const langButtons = LANG_PREFS.map(pref => {
    const b = document.createElement('button')
    b.className = 'preset'
    b.dataset.lang = pref
    b.textContent = langText[pref]
    b.addEventListener('click', () => actions.setLang(pref))
    langsEl.appendChild(b)
    return b
  })

  // 打字打到一半不要被夾範圍（輸入 "1" 會瞬間變成 "10"）→ 只在離開輸入框時正規化
  inputEl.addEventListener('input', () => {
    const v = Math.round(Number(inputEl.value))
    if (Number.isFinite(v) && v >= REST_MIN && v <= REST_MAX) actions.setRest(v)
  })
  inputEl.addEventListener('blur', () => actions.setRest(clampRest(inputEl.value)))

  return (v: View, state: State, settings: Settings) => {
    const sec = settings.restSeconds
    restNowEl.textContent = `${L.rest} ${mmss(sec * 1000)}`
    buttons.forEach(b => b.classList.toggle('on', Number(b.dataset.sec) === sec))
    langButtons.forEach(b => b.classList.toggle('on', b.dataset.lang === settings.lang))
    // 正在打字時不要把值寫回去，否則游標會跳掉
    if (document.activeElement !== inputEl) inputEl.value = String(sec)
    badgeEl.textContent = state

    // 眼鏡是比例字型、手機是等寬字型，所以這是「近似」而不是像素級鏡像；
    // 但爆版、行數跑掉、槽位漂移這類問題在這裡就看得出來，不必每次都開模擬器。
    mirrorEl.textContent = [v.head, '', ...padTo(v.lines, 3), '', v.foot].join('\n')
  }
}

function padTo(lines: string[], n: number): string[] {
  const out = lines.slice(0, n)
  while (out.length < n) out.push('')
  return out
}
