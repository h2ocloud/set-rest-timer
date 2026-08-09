import {
  waitForEvenAppBridge,
  TextContainerProperty,
  CreateStartUpPageContainer,
  TextContainerUpgrade,
  OsEventTypeList,
} from '@evenrealities/even_hub_sdk'
import { SCREEN_W, PAD, boxHeight, padLines, mmss } from './layout'
import { loadSettings, saveSettings, type Settings } from './settings'
import { viewFor, MAIN_LINES, type State, type View } from './screen'
import { mountCompanion } from './companion'
import { resolveLang, type Lang, type LangPref } from './i18n'

/**
 * Set Rest Timer — 組間休息計時，跑在 Even Realities G2 上。
 *
 * v0.2.0 的範圍是一句話：**做完一組 tap 一下，休息倒數開始；到點畫面會叫你。**
 * 眼鏡上不記課表、不記組數、不算訓練量 —— 那些在 v0.1.0 都有，
 * 但沒有一項會改變「現在該做什麼」，全部砍掉（論證見 docs/SA.md §5）。
 *
 * 保留下來的兩件事都是硬需求：
 * 1. G2 沒有喇叭也沒有震動 → 休息結束只能靠視覺，而且不能一閃即逝。
 *    做法不是把數字放大（文字容器沒有字級），而是操作**發亮面積**與**節奏**：
 *    平靜（進度條遞減）→ 預備（1 Hz 夾框閃）→ 到點（滿版亮框，持續 12 秒）。
 * 2. SDK 在 app 不在前景時會把計時器**整個掛起**（實測停了 7 分 19 秒）→
 *    倒數一律用絕對 deadline，並在每個輸入之前先 catchUp()。
 *
 * 全程零外部請求：設定存本機、計時器在前端跑，飛航模式下功能完全相同。
 *
 * v0.3.0 補上中英雙語（`app.json` 從第一版就宣告 en/zh，但字串是寫死的）。
 * 語言只影響字，不影響狀態機、幾何與時間常數，所以它只出現在 `render()` 的快照裡。
 */

// ---------- 幾何 ----------
//
// G2 舒適視區偏下 → 整組容器往下壓。三塊加起來 60..267，288 高還有餘裕。

const HEAD_Y = 60
const HEAD_H = boxHeight(1)             // 47
const MAIN_Y = 114
const MAIN_H = boxHeight(MAIN_LINES)    // 101
const FOOT_Y = 220
const FOOT_H = boxHeight(1)             // 47

// ---------- 時間常數 ----------

const TICK_MS = 200        // 單一心跳；推送另有去重把關，5 Hz 不會變成 5 次/秒的 BLE
const ALERT_MS = 12_000    // 到點提示自動收斂前的持續時間

let settings: Settings
/** 解析後的顯示語言（不是偏好；`auto` 已經在這裡被解成 zh 或 en 了） */
let lang: Lang = 'en'
let state: State = 'READY'

/** 休息應該結束的牆鐘時刻（絕對時間，不是剩餘毫秒累減） */
let restEndsAt = 0
/** 超休起算時刻。只有「提示放到自動收斂都沒被理會」時才會設，tap 掉就歸零 */
let overFrom = 0

const bridge = await waitForEvenAppBridge()

// ---------- 容器 ----------

// head 平常是空的：ALERT 時它才亮成一整條。「上面突然多出一條亮帶」本身就是訊號。
const head = new TextContainerProperty({
  xPosition: 0, yPosition: HEAD_Y, width: SCREEN_W, height: HEAD_H,
  borderWidth: 0, borderColor: 5, paddingLength: PAD,
  containerID: 1, containerName: 'head', content: '', isEventCapture: 0,
})

// 事件只送給 isEventCapture 的**文字**容器，所以主體區必須開著
const main = new TextContainerProperty({
  xPosition: 0, yPosition: MAIN_Y, width: SCREEN_W, height: MAIN_H,
  borderWidth: 0, borderColor: 5, paddingLength: PAD,
  containerID: 2, containerName: 'main', content: '', isEventCapture: 1,
})

const foot = new TextContainerProperty({
  xPosition: 0, yPosition: FOOT_Y, width: SCREEN_W, height: FOOT_H,
  borderWidth: 0, borderColor: 5, paddingLength: PAD,
  containerID: 3, containerName: 'foot', content: '', isEventCapture: 0,
})

const created = await bridge.createStartUpPageContainer(
  new CreateStartUpPageContainer({
    containerTotalNum: 3,
    textObject: [head, main, foot],
    imageObject: [],
  }),
)
if (created !== 0) console.error('createStartUpPageContainer failed:', created)

try {
  const info = await bridge.getDeviceInfo()
  // batteryLevel 實測不準，只記在 log 裡當環境佐證，畫面上一律不顯示
  console.log('device:', JSON.stringify(info?.status ?? {}))
} catch (err) {
  console.warn('getDeviceInfo unavailable:', err)
}

// ---------- 送畫面：內容沒變就不送 ----------

const sent: Record<number, string> = {}
let queue: Promise<unknown> = Promise.resolve()

function push(containerID: 1 | 2 | 3, containerName: string, content: string) {
  if (sent[containerID] === content) return
  sent[containerID] = content
  queue = queue.then(() =>
    bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID, containerName, content })),
  ).catch(err => console.error('textContainerUpgrade failed:', err))
}

let onCompanion: ((v: View, state: State, settings: Settings) => void) | null = null

function render() {
  const v = viewFor({ state, now: Date.now(), restSeconds: settings.restSeconds, restEndsAt, overFrom, lang })
  push(1, 'head', v.head)
  push(2, 'main', padLines(v.lines, MAIN_LINES))
  push(3, 'foot', v.foot)
  onCompanion?.(v, state, settings)
}

// ---------- 狀態轉移 ----------
//
// READY --tap--> REST --deadline--> ALERT --12s--> READY
//   ^              |                   |
//   +----- tap ----+------- tap -------+
//
// 兩條時間驅動的邊都在 catchUp() 裡；tap 一律走「換下一段」。

/**
 * 把「時間造成的狀態轉移」補到當下。心跳會呼叫，**每個輸入之前也會呼叫**。
 *
 * 後者不是保險，是必要的：SDK 會在 app 不在前景時把 setInterval 掛起
 * （模擬器 console 的 `[ShadowTimers] … queued`，實測連續 7 分 19 秒一拍都沒跑），
 * 回來時心跳可能還沒恢復，這時使用者按下的 tap 必須以「休息其實早就結束了」
 * 的狀態去解讀，而不是拿一個早就過期的狀態。
 */
function catchUp(now = Date.now()) {
  if (state === 'REST' && restEndsAt > 0 && now >= restEndsAt) {
    state = 'ALERT'
    console.log('[evenlift] REST -> ALERT at', new Date(now).toISOString(),
      'planned', new Date(restEndsAt).toISOString(), 'late', now - restEndsAt, 'ms')
  }
  if (state === 'ALERT' && now - restEndsAt >= ALERT_MS) {
    // 放到自動收斂都沒被理會 → 從「應該結束的那刻」起算超休，數字才誠實
    overFrom = restEndsAt
    state = 'READY'
    console.log('[evenlift] ALERT -> READY, unattended, over-rest from', new Date(overFrom).toISOString())
  }
}

/**
 * 唯一的主動線手勢。
 *
 * READY：我做完一組了 → 開始倒數。
 * REST / ALERT：我要上場了 → 收掉倒數。
 *
 * 主線只需要前者：倒數到點後不理它，12 秒後自己收，所以**一組一個 tap** 走完全場。
 */
function tap() {
  catchUp()
  if (state === 'READY') {
    restEndsAt = Date.now() + settings.restSeconds * 1000
    overFrom = 0
    state = 'REST'
    console.log('[evenlift] REST', settings.restSeconds, 's, ends at', new Date(restEndsAt).toISOString())
  } else {
    const over = state === 'ALERT' ? Date.now() - restEndsAt : 0
    // tap 掉提示＝人已經回來了，超休沒有意義；只有「沒被理會」才留下數字
    overFrom = 0
    state = 'READY'
    console.log('[evenlift] -> READY by tap, over', mmss(over))
  }
  render()
}

// ---------- 心跳：整支 app 只有這一個 timer ----------

function tick() {
  if (!settings) return          // 開機時 settings 還在 await，先不要動
  catchUp()
  render()
}

let ticker = 0

// ---------- 眼鏡事件 ----------

function eventTypeOf(envelope?: { eventType?: OsEventTypeList }): OsEventTypeList | null {
  if (!envelope) return null
  // CLICK_EVENT 是 0，protobuf 省略零值欄位 → 單擊的信封裡沒有 eventType。
  // 寫成 event.sysEvent?.eventType ?? CLICK 會把每個雜訊事件都當成單擊。
  return envelope.eventType ?? OsEventTypeList.CLICK_EVENT
}

const unsubscribe = bridge.onEvenHubEvent(event => {
  const sysType = eventTypeOf(event.sysEvent)
  const textType = eventTypeOf(event.textEvent)

  // DOUBLE_CLICK 要在 CLICK 之前判，放最外層，而且**排在 settings 就緒之前**：
  // handler 註冊完到 `await loadSettings()` 回來之間有一段空窗，KV 走手機端來回，
  // 真機上不保證多快、卡住就再也不回來。退出不需要 settings，這段期間雙擊照樣要能離開
  // ——「雙擊沒反應」是官方 rubric 的自動退件項。
  if (sysType === OsEventTypeList.DOUBLE_CLICK_EVENT || textType === OsEventTypeList.DOUBLE_CLICK_EVENT) {
    bridge.shutDownPageContainer(1); return
  }
  if (!settings) return          // 容器已建立但設定還沒載完，其餘輸入先忽略
  // 上下滑**不改變任何狀態**（v0.2.0 砍掉；見 SA.md §5）—— 滑錯不該有任何後果。
  // 但仍然走 tick()：它是一個真實輸入，代表人正在看，畫面該補到當下而不是停在
  // 心跳被掛起前的那一幀。順帶讓 QA 有辦法在不改變狀態的前提下取到畫面。
  if (textType === OsEventTypeList.SCROLL_TOP_EVENT || sysType === OsEventTypeList.SCROLL_TOP_EVENT) { tick(); return }
  if (textType === OsEventTypeList.SCROLL_BOTTOM_EVENT || sysType === OsEventTypeList.SCROLL_BOTTOM_EVENT) { tick(); return }
  if (sysType === OsEventTypeList.CLICK_EVENT || textType === OsEventTypeList.CLICK_EVENT) { tap(); return }

  // 切走時不做任何事：休息倒數是絕對時間，本來就該照樣走完
  if (sysType === OsEventTypeList.FOREGROUND_ENTER_EVENT) { tick(); return }
  if (sysType === OsEventTypeList.SYSTEM_EXIT_EVENT || sysType === OsEventTypeList.ABNORMAL_EXIT_EVENT) cleanup()
})

let cleanedUp = false
function cleanup() {
  if (cleanedUp) return
  cleanedUp = true
  window.clearInterval(ticker)
  unsubscribe()
}
window.addEventListener('beforeunload', cleanup)

// ---------- 手機端 companion ----------

settings = await loadSettings(bridge)
lang = resolveLang(settings.lang)
document.documentElement.lang = lang === 'zh' ? 'zh-Hant' : 'en'

const root = document.querySelector<HTMLDivElement>('#app')!

const actions = {
  tap,
  setRest(seconds: number) {
    settings = { ...settings, restSeconds: seconds }
    void saveSettings(bridge, settings)
    render()
  },
  setLang(pref: LangPref) {
    settings = { ...settings, lang: pref }
    void saveSettings(bridge, settings)
    lang = resolveLang(pref)
    document.documentElement.lang = lang === 'zh' ? 'zh-Hant' : 'en'
    // 整頁重建 → 上一份 updater 指向的節點已經不在文件裡，一定要換成新的
    onCompanion = mountCompanion(root, lang, actions)
    render()
  },
}

onCompanion = mountCompanion(root, lang, actions)

// 心跳最後才啟動：settings 就緒之後才讓狀態機開始跑
ticker = window.setInterval(tick, TICK_MS)

console.log('[evenlift] ready. rest =', settings.restSeconds, 's')
render()
