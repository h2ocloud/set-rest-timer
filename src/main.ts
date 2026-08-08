import {
  waitForEvenAppBridge,
  TextContainerProperty,
  ImageContainerProperty,
  ImageRawDataUpdate,
  CreateStartUpPageContainer,
  TextContainerUpgrade,
  OsEventTypeList,
} from '@evenrealities/even_hub_sdk'
import { SCREEN_W, PAD, boxHeight, padLines, mmss } from './layout'
import {
  loadSettings, saveSettings, loadSession, saveSession, clearSession, newSession,
  nextCursor, prevCursor, totalSets,
  type Settings, type Session, type Routine, type Exercise,
} from './workout'
import { viewFor, type State, type View } from './screen'
import { mountCompanion } from './companion'
import { renderBigText, DIG_LEFT_W, DIG_RIGHT_W, DIG_H, DIG_Y } from './bigdigit'

/**
 * EvenLift — 重訓組數與休息計時，跑在 Even Realities G2 上。
 *
 * 情境：手上握著槓鈴、視線不方便離開。所以整支 app 只有一個主動線手勢（tap），
 * 而且必須假設**使用者沒有在看螢幕**。
 *
 * G2 沒有喇叭也沒有震動 → 休息結束只能靠視覺。做法不是「把數字放大」
 * （文字容器沒有字級，影像容器又跟不上每秒一幀），而是操作**發亮面積**與**節奏**：
 *   平靜（進度條遞減）→ 預備（1 Hz 夾框閃爍）→ 到點（滿版亮框，持續 12 秒）。
 * 完整論證見 docs/UIUX.md §4。
 *
 * 全程零外部請求：課表存本機、計時器在前端跑，飛航模式下功能完全相同。
 */

// ---------- 大數字（影像容器）評估開關 ----------

/**
 * 倒數要每秒換一次畫面，而官方 image 模板明載 BLE 約 0.5–2 s 一幀。
 * 1 幀/秒 對上這條通道最好剛好打平、最壞慢一倍 —— 倒數慢一倍就是壞掉。
 * 所以出貨是 false，走文字層的「發亮面積」路線。詳見 docs/SD.md §7。
 * 真機若實測 BLE 比官方數字寬裕，改成 true 即可，其餘不用動。
 */
const BIG_DIGITS = false

// ---------- 幾何 ----------

const HEAD_Y = BIG_DIGITS ? 30 : 38
const HEAD_H = boxHeight(1)                    // 47
const MAIN_LINES = BIG_DIGITS ? 1 : 4
const MAIN_Y = BIG_DIGITS ? 180 : 88
const MAIN_H = boxHeight(MAIN_LINES)           // 47 / 128
const FOOT_Y = BIG_DIGITS ? 230 : 220
const FOOT_H = boxHeight(1)                    // 47

// ---------- 時間常數 ----------

const TICK_MS = 200        // 單一心跳；推送另有去重把關，5 Hz 不會變成 5 次/秒的 BLE
const ALERT_MS = 12_000    // 提示自動收斂前的持續時間
const HINT_MS = 3_000      // 進場提示字停留時間
// 閃爍相位、預備門檻、超休級距屬於「畫面」，放在 screen.ts

let settings: Settings
let session: Session | null = null
let state: State = 'IDLE'

/** 休息應該結束的牆鐘時刻（絕對時間，不是剩餘毫秒累減） */
let restEndsAt = 0
let restTotalMs = 0
/** 進 REST 的時刻，用來算這一組實際休了多久（含超休） */
let restStartedAt = 0
/** HOLD 時凍結的剩餘毫秒 */
let restLeftMs = 0
/** 提示開始時刻＝原本的 restEndsAt，所以超休是從「應該結束」那刻起算，誠實 */
let alertFrom = 0
/** 提示收斂後仍在累計的超休起點；記錄下一組時歸零 */
let overFrom = 0
let hintUntil = 0
let hintText = ''

const bridge = await waitForEvenAppBridge()

// ---------- 容器 ----------

const head = new TextContainerProperty({
  xPosition: 0, yPosition: HEAD_Y, width: SCREEN_W, height: HEAD_H,
  borderWidth: 0, borderColor: 5, paddingLength: PAD,
  containerID: 1, containerName: 'head', content: '', isEventCapture: 0,
})

// 捲動事件只送給 isEventCapture 的**文字**容器（影像容器收不到），所以主體區必須開著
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

// 影像容器單一上限 288×144 → 576 寬要左右兩塊拼
const digL = new ImageContainerProperty({
  xPosition: 0, yPosition: DIG_Y, width: DIG_LEFT_W, height: DIG_H,
  containerID: 4, containerName: 'digL',
})
const digR = new ImageContainerProperty({
  xPosition: DIG_LEFT_W, yPosition: DIG_Y, width: DIG_RIGHT_W, height: DIG_H,
  containerID: 5, containerName: 'digR',
})

const created = await bridge.createStartUpPageContainer(
  new CreateStartUpPageContainer({
    containerTotalNum: BIG_DIGITS ? 5 : 3,
    textObject: [head, main, foot],
    imageObject: BIG_DIGITS ? [digL, digR] : [],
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

let bigSent = ''
function pushBig(text: string) {
  if (!BIG_DIGITS || text === bigSent) return
  bigSent = text
  queue = queue.then(async () => {
    const [left, right] = await renderBigText(text)
    for (const [containerID, containerName, imageData] of
      [[4, 'digL', left], [5, 'digR', right]] as const) {
      const r = await bridge.updateImageRawData(new ImageRawDataUpdate({ containerID, containerName, imageData }))
      if (r !== 'success') console.error('updateImageRawData:', containerID, r)
    }
  }).catch(err => console.error('big digits failed:', err))
}

// ---------- 目前指到什麼 ----------

function routine(): Routine {
  return settings.routines.find(r => r.id === settings.activeRoutineId) ?? settings.routines[0]
}

function currentExercise(): Exercise | null {
  if (!session) return null
  return routine().exercises[session.cursor.ex] ?? null
}

function snapshot(now = Date.now()) {
  return {
    state, now,
    routine: routine(),
    session,
    restEndsAt,
    restTotalMs,
    restLeftMs,
    overFrom,
    // 提示的「還在不在」由狀態機決定，screen.ts 只負責畫
    hint: now < hintUntil ? hintText : '',
  }
}

let onCompanion: ((v: View, ctx: { state: string; settings: Settings; hasSession: boolean }) => void) | null = null

function render() {
  const v = viewFor(snapshot())
  push(1, 'head', v.head)
  push(2, 'main', BIG_DIGITS ? padLines([v.lines[3]], 1) : padLines(v.lines, MAIN_LINES))
  push(3, 'foot', v.foot)
  pushBig(v.big)
  onCompanion?.(v, { state, settings, hasSession: resumable() })
}

// ---------- 狀態轉移 ----------

function hint(text: string) {
  hintText = text
  hintUntil = Date.now() + HINT_MS
}

function persist() {
  if (session) void saveSession(bridge, session)
}

function clearRest() {
  restEndsAt = 0
  restTotalMs = 0
  restLeftMs = 0
  alertFrom = 0
}

function enterWork(msg?: string) {
  state = 'WORK'
  clearRest()
  if (msg) hint(msg)
}

function enterRest(seconds: number) {
  const now = Date.now()
  restStartedAt = now
  if (seconds <= 0) {          // 課表把休息設成 0：直接進下一組，不要卡一個 0:00 畫面
    enterWork('NO REST  TAP = SET DONE')
    return
  }
  state = 'REST'
  restTotalMs = seconds * 1000
  restEndsAt = now + restTotalMs
  overFrom = 0
  hint('TAP = HOLD    DOWN = SKIP')
  console.log('[evenlift] REST', seconds, 's, ends at', new Date(restEndsAt).toISOString())
}

function finish() {
  if (!session) return
  session.endedAt = Date.now()
  state = 'DONE'
  clearRest()
  overFrom = 0
  persist()
}

/** WORK：記錄 cursor 這一組 → cursor 前進 → 開始休息（或結束整份） */
function logSet() {
  const r = routine()
  const e = currentExercise()
  if (!session || !e) return
  const now = Date.now()

  // 上一組的實際休息時間（含超休）在這一刻才確定，補回去
  const last = session.logs.at(-1)
  if (last && last.restMs === 0 && restStartedAt > 0) last.restMs = now - restStartedAt

  session.logs.push({
    ex: session.cursor.ex, set: session.cursor.set,
    reps: e.reps, weight: e.weight, at: now, restMs: 0,
  })
  overFrom = 0

  const nxt = nextCursor(r, session.cursor)
  if (!nxt) { finish(); return }
  session.cursor = nxt
  enterRest(e.rest)
  persist()
}

/** 上滑＝真正的 undo：退回上一組**並且**刪掉那一筆紀錄，不然總結會說謊 */
function undoSet() {
  const r = routine()
  if (!session) return
  // 訓練中 cursor 指的是「接下來要做的那一組」，所以要撤的是它的前一格；
  // 但整份做完時 cursor 停在最後一組（沒有下一格可指），這時要撤的就是 cursor 本身。
  const prev = state === 'DONE' ? session.cursor : prevCursor(r, session.cursor)
  session.logs = session.logs.filter(l => !(l.ex === prev.ex && l.set === prev.set))
  session.cursor = prev
  session.endedAt = null
  overFrom = 0
  enterWork('UNDO')
  persist()
}

/** 下滑＝快轉：不記錄，直接跳過這一組 */
function skipSet() {
  const r = routine()
  if (!session) return
  const nxt = nextCursor(r, session.cursor)
  if (!nxt) { finish(); return }
  session.cursor = nxt
  overFrom = 0
  enterWork('SKIPPED')
  persist()
}

function startOrResume() {
  if (!session) session = newSession(routine())
  enterWork('TAP = SET DONE')
  persist()
}

function tap() {
  catchUp()
  const now = Date.now()
  switch (state) {
    case 'IDLE':
      startOrResume()
      break
    case 'WORK':
      logSet()
      break
    case 'REST':
      restLeftMs = Math.max(0, restEndsAt - now)
      state = 'HOLD'
      hint('TAP = RESUME')
      break
    case 'HOLD':
      restEndsAt = now + restLeftMs
      state = 'REST'
      hint('RESUMED')
      break
    case 'ALERT':
      overFrom = alertFrom
      enterWork('TAP = SET DONE')
      break
    case 'DONE':
      session = null
      state = 'IDLE'
      void clearSession(bridge)
      break
  }
  render()
}

function resumable(): boolean {
  return !!session && session.logs.length > 0
}

function up() {
  catchUp()
  if (state === 'IDLE') {
    // 有未完成的場次時不給換課表：換掉等於把已經記的組數丟掉，那要走手機的 RESET
    if (resumable()) hint('RESUME OR RESET FIRST')
    else pickRoutine(-1)
  } else {
    // DONE 也允許撤銷 —— 最後一組誤觸就結束整場，只能靠這條救回來
    undoSet()
  }
  render()
}

function down() {
  catchUp()
  if (state === 'IDLE') {
    if (resumable()) hint('RESUME OR RESET FIRST')
    else pickRoutine(1)
  } else if (state === 'REST' || state === 'HOLD') {
    // 跳過休息：cursor 不動（它已經指向下一組），只是不等了
    const last = session?.logs.at(-1)
    if (last && last.restMs === 0 && restStartedAt > 0) last.restMs = Date.now() - restStartedAt
    enterWork('REST SKIPPED')
    persist()
  } else if (state !== 'DONE') {
    skipSet()
  }
  render()
}

function pickRoutine(delta: number) {
  const i = settings.routines.findIndex(r => r.id === settings.activeRoutineId)
  const n = settings.routines.length
  settings.activeRoutineId = settings.routines[((i < 0 ? 0 : i) + delta + n) % n].id
  void saveSettings(bridge, settings)
}

// ---------- 心跳：整支 app 只有這一個 timer ----------

/**
 * 巢狀 setTimeout + 世代號的做法（EvenVocab）在倒數計時上太脆弱：
 * 漏一次 clearTimer 就會有兩個 timer 同時跑，漏一次 seq++ 就會靜默死掉。
 * 這裡改成單一心跳 + 絕對 deadline：
 *   - 不會累積漂移（每拍用 Date.now() 重算）
 *   - 節流只讓畫面更新變粗，deadline 判斷不會被錯過（下一拍照樣成立）
 *   - 切走再回來不用補算，deadline 本來就在那
 */
/**
 * 把「時間造成的狀態轉移」補到當下。心跳會呼叫，**每個輸入之前也會呼叫**。
 *
 * 後者不是保險，是必要的：SDK 會在 app 不在前景時把 setInterval 掛起
 * （模擬器 console 的 `[ShadowTimers] … queued`），回來時心跳可能還沒跑，
 * 這時使用者按下的 tap 必須以「休息其實早就結束了」的狀態去解讀，而不是拿舊狀態。
 */
function catchUp(now = Date.now()) {
  if (state === 'REST' && restEndsAt > 0 && now >= restEndsAt) {
    alertFrom = restEndsAt
    state = 'ALERT'
    console.log('[evenlift] REST -> ALERT at', new Date(now).toISOString(),
      'planned', new Date(restEndsAt).toISOString(), 'late', now - restEndsAt, 'ms')
  }
  if (state === 'ALERT' && now - alertFrom >= ALERT_MS) {
    const over = now - alertFrom
    overFrom = alertFrom       // 必須在 enterWork() 之前：clearRest() 會把 alertFrom 歸零
    enterWork()
    console.log('[evenlift] ALERT -> WORK, over-rest', mmss(over))
  }
}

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
  // 寫成 event.sysEvent?.eventType ?? CLICK 會把每個雜訊事件都當成單擊 → 每來一個就記一組。
  return envelope.eventType ?? OsEventTypeList.CLICK_EVENT
}

const unsubscribe = bridge.onEvenHubEvent(event => {
  if (!settings) return          // 容器已建立但設定還沒載完，先忽略輸入
  const sysType = eventTypeOf(event.sysEvent)
  const textType = eventTypeOf(event.textEvent)

  // DOUBLE_CLICK 要在 CLICK 之前判，而且放最外層：不管從哪個信封來都得能離開
  if (sysType === OsEventTypeList.DOUBLE_CLICK_EVENT || textType === OsEventTypeList.DOUBLE_CLICK_EVENT) {
    bridge.shutDownPageContainer(1); return
  }
  if (textType === OsEventTypeList.SCROLL_TOP_EVENT || sysType === OsEventTypeList.SCROLL_TOP_EVENT) { up(); return }
  if (textType === OsEventTypeList.SCROLL_BOTTOM_EVENT || sysType === OsEventTypeList.SCROLL_BOTTOM_EVENT) { down(); return }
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
session = await loadSession(bridge)
if (session && !settings.routines.some(r => r.id === session!.routineId)) session = null
if (session) settings.activeRoutineId = session.routineId

const companion = mountCompanion(document.querySelector<HTMLDivElement>('#app')!, {
  tap, up, down,
  reset() {
    session = null
    state = 'IDLE'
    void clearSession(bridge)
    render()
  },
  pickRoutine(id: string) {
    if (session && session.logs.length) return
    settings.activeRoutineId = id
    session = null
    state = 'IDLE'
    void saveSettings(bridge, settings)
    void clearSession(bridge)
    render()
  },
  updateSettings(mutate: (s: Settings) => void) {
    mutate(settings)
    void saveSettings(bridge, settings)
    render()
  },
})

onCompanion = companion

// 心跳最後才啟動：settings/session 都就緒之後才讓狀態機開始跑
ticker = window.setInterval(tick, TICK_MS)

console.log('[evenlift] ready. routine =', routine().name, 'sets =', totalSets(routine()),
  'resumable =', resumable())
render()
