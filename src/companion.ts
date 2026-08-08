/**
 * 手機端 companion。
 *
 * 眼鏡上只有 tap / 雙擊 / 上下滑四種粗輸入，編一個數字要按幾十次，
 * 所以**所有課表編輯都在這裡**（見 docs/SA.md N-8）。
 *
 * 視覺沿用 EvenVocab 的點陣終端風（系統等寬字型、不外連 CDN、方角細線磷光綠）：
 * 手機頁是「控制台」、眼鏡是「顯示器」，兩邊看起來要像同一個東西。
 */

import { LIMITS, sanitizeName, totalSets, type Settings, type Routine } from './workout'
import type { View } from './screen'

export interface CompanionCtx {
  state: string
  settings: Settings
  hasSession: boolean
}

export interface CompanionActions {
  tap(): void
  up(): void
  down(): void
  reset(): void
  pickRoutine(id: string): void
  updateSettings(mutate: (s: Settings) => void): void
}

const FIELDS = [
  { key: 'sets', label: '組', width: 3 },
  { key: 'reps', label: '次', width: 4 },
  { key: 'weight', label: 'KG', width: 4 },
  { key: 'rest', label: '休息', width: 4 },
] as const

export function mountCompanion(
  root: HTMLElement,
  actions: CompanionActions,
): (v: View, ctx: CompanionCtx) => void {
  root.innerHTML = `
    <main class="term">
      <div class="row">
        <span class="brand">EVENLIFT</span>
        <span id="summary" class="dim"></span>
      </div>

      <div id="tabs" class="tabs"></div>

      <div class="card">
        <div class="thead">
          <span class="cname">動作</span>
          ${FIELDS.map(f => `<span class="cnum">${f.label}</span>`).join('')}
          <span class="cdel"></span>
        </div>
        <div id="rows"></div>
        <button id="addex" class="btn sm wide">+ 新增動作</button>
      </div>

      <div class="grid4">
        <button id="c-tap" class="btn">TAP</button>
        <button id="c-up" class="btn sm">上滑</button>
        <button id="c-down" class="btn sm">下滑</button>
        <button id="c-reset" class="btn sm">RESET</button>
      </div>

      <section class="stage">
        <div id="statebadge" class="badge"></div>
        <pre id="mirror" class="mirror"></pre>
      </section>

      <p class="note">眼鏡：<b>tap</b> 記一組 · 休息中 <b>tap</b> 暫停／繼續<br>
      <b>上滑</b> 撤銷上一組 · <b>下滑</b> 跳過休息／這一組 · <b>雙擊</b> 離開<br>
      沒有喇叭，休息結束靠畫面：最後 10 秒開始閃，到點整屏亮框持續 12 秒</p>
    </main>
  `

  const tabsEl = root.querySelector<HTMLDivElement>('#tabs')!
  const rowsEl = root.querySelector<HTMLDivElement>('#rows')!
  const mirrorEl = root.querySelector<HTMLPreElement>('#mirror')!
  const summaryEl = root.querySelector<HTMLSpanElement>('#summary')!
  const badgeEl = root.querySelector<HTMLDivElement>('#statebadge')!

  root.querySelector('#c-tap')!.addEventListener('click', () => actions.tap())
  root.querySelector('#c-up')!.addEventListener('click', () => actions.up())
  root.querySelector('#c-down')!.addEventListener('click', () => actions.down())
  root.querySelector('#c-reset')!.addEventListener('click', () => actions.reset())
  root.querySelector('#addex')!.addEventListener('click', () => {
    actions.updateSettings(s => {
      active(s).exercises.push({ name: 'NEW EXERCISE', sets: 3, reps: 10, weight: 20, rest: 90 })
    })
  })

  function active(s: Settings): Routine {
    return s.routines.find(r => r.id === s.activeRoutineId) ?? s.routines[0]
  }

  function renderTabs(s: Settings, locked: boolean) {
    tabsEl.innerHTML = ''
    s.routines.forEach(r => {
      const b = document.createElement('button')
      b.className = 'tab' + (r.id === s.activeRoutineId ? ' on' : '')
      b.textContent = r.name
      b.disabled = locked && r.id !== s.activeRoutineId
      b.addEventListener('click', () => actions.pickRoutine(r.id))
      tabsEl.appendChild(b)
    })
    const add = document.createElement('button')
    add.className = 'tab add'
    add.textContent = '+'
    add.title = '新增課表'
    add.addEventListener('click', () => {
      actions.updateSettings(st => {
        const id = `r-${Date.now()}`
        st.routines.push({
          id, name: `ROUTINE ${st.routines.length + 1}`,
          exercises: [{ name: 'NEW EXERCISE', sets: 3, reps: 10, weight: 20, rest: 90 }],
        })
        st.activeRoutineId = id
      })
    })
    tabsEl.appendChild(add)
  }

  function renderRows(s: Settings) {
    const r = active(s)
    rowsEl.innerHTML = ''
    r.exercises.forEach((ex, i) => {
      const line = document.createElement('div')
      line.className = 'trow'

      const name = document.createElement('input')
      name.className = 'cname inp'
      name.value = ex.name
      name.spellcheck = false
      // 眼鏡字型只保得住 ASCII，離開輸入框時就正規化，讓使用者馬上看到真實結果
      name.addEventListener('input', () => actions.updateSettings(st => { active(st).exercises[i].name = name.value }))
      name.addEventListener('blur', () => {
        const clean = sanitizeName(name.value)
        name.value = clean
        actions.updateSettings(st => { active(st).exercises[i].name = clean })
      })
      line.appendChild(name)

      FIELDS.forEach(f => {
        const inp = document.createElement('input')
        inp.className = 'cnum inp'
        inp.type = 'number'
        inp.inputMode = 'numeric'
        inp.min = String(LIMITS[f.key][0])
        inp.max = String(LIMITS[f.key][1])
        inp.value = String(ex[f.key])
        inp.addEventListener('input', () => {
          const [lo, hi] = LIMITS[f.key]
          const v = Math.min(hi, Math.max(lo, Math.round(Number(inp.value) || 0)))
          actions.updateSettings(st => { active(st).exercises[i][f.key] = v })
        })
        line.appendChild(inp)
      })

      const del = document.createElement('button')
      del.className = 'cdel del'
      del.textContent = 'x'
      del.title = '刪除這個動作'
      del.addEventListener('click', () => {
        actions.updateSettings(st => {
          const list = active(st).exercises
          if (list.length > 1) list.splice(i, 1)
        })
      })
      line.appendChild(del)

      rowsEl.appendChild(line)
    })
  }

  // 結構有變（換課表 / 增刪動作）才重建表格，否則打字打到一半會被重繪吃掉焦點
  let structureKey = ''

  return (v: View, ctx: CompanionCtx) => {
    const s = ctx.settings
    const r = active(s)
    const locked = ctx.hasSession
    const key = `${s.routines.length}|${s.activeRoutineId}|${r.exercises.length}|${locked}`
    if (key !== structureKey) {
      structureKey = key
      renderTabs(s, locked)
      renderRows(s)
    }

    summaryEl.textContent = `${r.exercises.length} EX  ${totalSets(r)} SETS`
    badgeEl.textContent = ctx.state

    // 眼鏡是比例字型、手機是等寬字型，所以這是「近似」而不是像素級鏡像；
    // 但爆版、行數跑掉、槽位漂移這類問題在這裡就看得出來，不必每次都開模擬器。
    mirrorEl.textContent = [v.head, '', ...padTo(v.lines, 4), '', v.foot].join('\n')
  }
}

function padTo(lines: string[], n: number): string[] {
  const out = lines.slice(0, n)
  while (out.length < n) out.push('')
  return out
}
