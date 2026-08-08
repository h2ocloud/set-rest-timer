/**
 * 手機端 companion。
 *
 * v0.1.0 這裡是一整套課表編輯器（分頁、表格、動作增刪、四個數字欄位）。
 * v0.2.0 全部砍掉，只剩**休息幾秒**一個設定 —— 因為眼鏡上也只剩這一件事在跑。
 *
 * 視覺沿用點陣終端風（系統等寬字型、不外連 CDN、方角細線磷光綠）：
 * 手機頁是「控制台」、眼鏡是「顯示器」，兩邊看起來要像同一個東西。
 */

import { REST_PRESETS, REST_MIN, REST_MAX, clampRest, type Settings } from './settings'
import type { View, State } from './screen'
import { mmss } from './layout'

export interface CompanionActions {
  tap(): void
  setRest(seconds: number): void
}

export function mountCompanion(
  root: HTMLElement,
  actions: CompanionActions,
): (v: View, state: State, settings: Settings) => void {
  root.innerHTML = `
    <main class="term">
      <div class="row">
        <span class="brand">EVENLIFT</span>
        <span id="restnow" class="dim"></span>
      </div>

      <div class="card">
        <div class="label">組間休息</div>
        <div id="presets" class="presets"></div>
        <div class="custom">
          <input id="restinput" class="inp" type="number" inputmode="numeric"
                 min="${REST_MIN}" max="${REST_MAX}" step="5" />
          <span class="dim">秒</span>
        </div>
      </div>

      <button id="c-tap" class="btn">TAP</button>

      <section class="stage">
        <div id="statebadge" class="badge"></div>
        <pre id="mirror" class="mirror"></pre>
      </section>

      <p class="note">眼鏡上只有一個手勢：<b>做完一組 tap 一下</b>，休息倒數就開始。<br>
      倒數到點畫面會亮起來叫你，不理它 12 秒後自己收；想提早上場就再 tap 一下。<br>
      <b>雙擊</b>離開 app。沒有喇叭，所以提示是視覺的：最後 10 秒開始閃，到點整屏亮框。</p>
    </main>
  `

  const presetsEl = root.querySelector<HTMLDivElement>('#presets')!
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

  // 打字打到一半不要被夾範圍（輸入 "1" 會瞬間變成 "10"）→ 只在離開輸入框時正規化
  inputEl.addEventListener('input', () => {
    const v = Math.round(Number(inputEl.value))
    if (Number.isFinite(v) && v >= REST_MIN && v <= REST_MAX) actions.setRest(v)
  })
  inputEl.addEventListener('blur', () => actions.setRest(clampRest(inputEl.value)))

  return (v: View, state: State, settings: Settings) => {
    const sec = settings.restSeconds
    restNowEl.textContent = `REST ${mmss(sec * 1000)}`
    buttons.forEach(b => b.classList.toggle('on', Number(b.dataset.sec) === sec))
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
