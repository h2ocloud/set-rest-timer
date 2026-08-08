# SD — 系統設計：EvenLift

> 角色：SD · 版本 0.1.0 · 2026-08-08
> 上游：[SA.md](SA.md)　下游：[UIUX.md](UIUX.md)、[QA.md](QA.md)

---

## 1. 架構總覽

```
┌───────────────────────────────────────────────────────────────────┐
│  手機 Even App（WebView）                                          │
│                                                                   │
│  ┌───────────────┐   actions    ┌──────────────────────────────┐  │
│  │ companion.ts  │─────────────►│  main.ts                     │  │
│  │ 手機端 UI     │              │  ── 狀態機 (IDLE/WORK/REST/  │  │
│  │ 課表編輯      │◄─────────────│      HOLD/ALERT/DONE)        │  │
│  │ 鏡像 / 控制   │   onRender   │  ── 單一 tick(200ms)+catchUp │  │
│  └───────────────┘              │  ── render() → push() 去重   │  │
│         │                       └───────┬──────────────────────┘  │
│         │                               │ snapshot                │
│         │                               ▼                         │
│         │                       ┌──────────────────┐              │
│         │                       │ screen.ts        │  ← 純函式    │
│         │                       │ 狀態 → 三個容器  │              │
│         │                       │ 的字串（無副作用）│             │
│         │                       └───────┬──────────┘              │
│         ▼                               ▼                         │
│  ┌───────────────┐              ┌──────────────────┐              │
│  │ workout.ts    │              │ layout.ts        │              │
│  │ 型別 / 預設   │              │ center / bar /   │              │
│  │ 課表・場次    │              │ row / 三段對齊   │              │
│  │ 讀寫 KV       │              │ (用 pretext 量寬)│              │
│  └───────┬───────┘              └──────────────────┘              │
│          │                                                        │
│          │              ┌──────────────────┐                      │
│          │              │ bigdigit.ts      │  ← 預設不啟用        │
│          │              │ canvas 大數字    │     見 §7            │
│          │              └──────────────────┘                      │
│          ▼                              │                         │
│  ┌────────────────────────────────────────────────────────────┐   │
│  │  @evenrealities/even_hub_sdk   bridge                      │   │
│  │  setLocalStorage / getLocalStorage / createStartUpPage…    │   │
│  │  textContainerUpgrade / updateImageRawData / onEvenHubEvent│   │
│  └────────────────────────────────┬───────────────────────────┘   │
└───────────────────────────────────┼───────────────────────────────┘
                                    │ BLE
                                    ▼
                        ┌───────────────────────┐
                        │  G2 眼鏡  576×288     │
                        │  LVGL · 4-bit 灰階    │
                        │  tap / 2tap / 上下滑  │
                        └───────────────────────┘
```

**零外部相依**：沒有 fetch、沒有 API base、沒有金鑰。整支 app 的資料來源只有 `bridge.getLocalStorage`
與程式內建的三份預設課表。

### 模組職責

| 檔案 | 職責 | 不負責 |
|---|---|---|
| `src/workout.ts` | 型別、預設課表、settings/session 的讀寫與正規化、總結統計 | 不知道畫面、不知道狀態機 |
| `src/layout.ts` | LVGL 文字排版工具（置中、進度條、全寬橫列、三段對齊、行數計算） | 不知道業務語意 |
| `src/screen.ts` | **純函式**：吃一個狀態快照，吐出 head/main/foot 三個字串 | 不碰 bridge、不碰計時器、不改任何狀態 |
| `tools/preview.ts` | 在 Node 裡把每個狀態確定性渲染 + 逐行像素量測（見 §11） | 不進 bundle |
| `src/bigdigit.ts` | canvas 畫大數字 → 切成左右兩張 PNG 給影像容器 | 預設不被呼叫（§7） |
| `src/companion.ts` | 手機端 DOM：課表編輯器、控制鈕、眼鏡鏡像 | 不直接碰 bridge，一律透過注入的 actions |
| `src/main.ts` | 狀態機、tick、事件解析、render/push、開機流程 | 排版細節與資料細節都外包出去 |

---

## 2. 狀態機（本專案的核心）

### 2.1 狀態

| 狀態 | 意義 | 有在跑的時鐘 |
|---|---|---|
| `IDLE` | 課表已載入，還沒開始（或已結束後回到待機） | 無 |
| `WORK` | 正在做 `cursor` 指到的那一組（或正準備做） | 無（做幾下是人在數，不是 app 在數） |
| `REST` | 組間休息倒數中 | `restEndsAt`（絕對時間） |
| `HOLD` | 休息倒數被暫停 | 無（剩餘秒數凍結在 `restLeftMs`） |
| `ALERT` | 休息已到點，正在做無聲提示 | `alertFrom`（用來算閃爍相位與超休秒數） |
| `DONE` | 整份課表做完，顯示總結 | 無 |

> **為什麼「暫停」只掛在休息上**：整支 app 只有一個時鐘在跑，就是休息倒數。
> WORK 狀態下沒有任何東西在倒數（做幾下是人在數的），所以「暫停 WORK」沒有語意。
> 這讓 tap 在每個狀態下都只有一個明確意思，不需要模式切換鍵——而我們也沒有多的按鍵可以給。

### 2.2 事件

眼鏡端只有四種輸入，全部要用掉，而且每個狀態下語意都必須唯一。

| 事件 | 來源 |
|---|---|
| `TAP` | `sysEvent`/`textEvent` 的 `CLICK_EVENT`（⚠️ 見 §5） |
| `DTAP` | `DOUBLE_CLICK_EVENT` |
| `UP` | `SCROLL_TOP_EVENT` |
| `DOWN` | `SCROLL_BOTTOM_EVENT` |
| `TICK` | 內部 200 ms 心跳 |
| `FG_IN` / `FG_OUT` | `FOREGROUND_ENTER/EXIT_EVENT` |

### 2.3 轉移表

```
                    ┌──────────────────────── DTAP（任何狀態）─────────────► 離開 app
                    │
   ┌──────┐  TAP   ┌──────┐  TAP：記一組 + cursor++            ┌──────┐
   │ IDLE │───────►│ WORK │────────────┬──── 還有下一組 ───────►│ REST │
   └──────┘        └──────┘            │                        └──────┘
      ▲              ▲  │              └──── 已是最後一組 ──┐      │  ▲
      │              │  │ UP:  cursor--（撤銷最後一筆）     │      │  │
      │              │  │ DOWN: cursor++（不記錄，跳過）    │      │  │ TAP
      │              │  ▼                                   │      │  ▼
      │              │ （留在 WORK）                        │   ┌──────┐
      │              │                                      │   │ HOLD │
      │              │ TAP / 超時 12s                       │   └──────┘
      │           ┌───────┐                                 │      │
      │           │ ALERT │◄──── TICK：now >= restEndsAt ────┼──────┘
      │           └───────┘                                  │
      │              │ UP → cursor--                         │
      │              │ DOWN → cursor++                       ▼
      │              │                                   ┌──────┐
      └──── TAP ─────┴───────────────────────────────────│ DONE │
                                                          └──────┘
                          REST/HOLD 的 DOWN = 跳過休息 → WORK（cursor 不動）
                          REST/HOLD 的 UP   = 撤銷剛才那一組 → WORK（cursor--）
```

逐條寫成表（實作就是照這張表 switch）：

| 狀態 | TAP | UP | DOWN | TICK |
|---|---|---|---|---|
| `IDLE` | 開始／續跑 → `WORK` | 切上一份課表（有未完成場次時不動作，只提示） | 切下一份課表（同左） | — |
| `WORK` | 記錄 `cursor` 這一組 → `cursor++`；還有下一組則 → `REST`（`restEndsAt = now + rest*1000`），否則 → `DONE` | `cursor--` 並刪掉該組的紀錄（撤銷） | `cursor++`，**不**記錄（跳過這組） | — |
| `REST` | → `HOLD`（`restLeftMs = restEndsAt - now`） | 撤銷上一筆 → `cursor--` → `WORK` | 跳過休息 → `WORK` | `now >= restEndsAt` → `ALERT`（`alertFrom = restEndsAt`） |
| `HOLD` | → `REST`（`restEndsAt = now + restLeftMs`） | 同 `REST` | 同 `REST` | — |
| `ALERT` | → `WORK`（收掉提示） | 撤銷上一筆 → `cursor--` → `WORK` | `cursor++` → `WORK` | `now - alertFrom >= 12000` → `WORK`（自動收斂，但 main 第 ④ 行繼續顯示超休 `+m:ss`） |
| `DONE` | → `IDLE`（清掉 session，可以再開一場） | 撤銷**最後一組** → `WORK`（誤觸最後一次 tap 的救命路徑） | — | — |

⚠️ **`DONE` 的 `cursor` 語意跟訓練中不一樣**：訓練中 `cursor` 指「接下來要做的那一組」，
所以撤銷的目標是 `prevCursor(cursor)`；但整份做完時沒有下一格可指，`cursor` 停在**最後一組**，
撤銷的目標就是 `cursor` 自己。這條在實作時漏掉會讓 DONE 撤銷退錯一格（QA-11 就是這樣抓到的）。

`FG_OUT`：什麼都不做。**倒數是絕對時間，切走照樣走完**——這是對的行為，休息時間本來就在流逝。
`FG_IN`：`render()` 一次；如果回來時 `REST` 早就過期，`tick()` 下一拍（≤200 ms）自然會進 `ALERT`。

### 2.4 `cursor` 前進／後退

```ts
// exercises = [{sets:5},{sets:4},{sets:3}]  → 扁平化成 (ex,set) 序列
next(cursor): set+1 < ex.sets ? {ex, set+1} : {ex+1, set:0}   // 溢出 → DONE
prev(cursor): set > 0 ? {ex, set-1} : {ex-1, set: last(ex-1)} // 到頂就停在 (0,0)
```

「撤銷」＝ `cursor = prev(cursor)` **並且**丟掉 `logs` 裡座標等於新 cursor 的那一筆。
所以 UP 是真正的 undo，不只是移動游標。

---

## 3. 容器佈局

### 3.1 幾何常數

| 常數 | 值 | 來源 |
|---|---|---|
| `SCREEN_W / SCREEN_H` | 576 / 288 | 硬體 |
| `LINE_H` | 27 | LVGL 行高，不可改 |
| `PAD` | 8 | 內寬 560 |
| `INNER_W` | 560 | `576 - 2*8` |
| 容器高度公式 | `行數 * 27 + 2 * PAD + 4` | 那個 `+4` 是 LVGL 內部餘裕；不留就會少算一行並長出捲軸 |

### 3.2 座標表（`BIG_DIGITS = false`，出貨組態）

| ID | name | x | y | w | h | pad | 行數 | isEventCapture | 內容 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `head` | 0 | 38 | 576 | 47 | 8 | 1 | 0 | 狀態標題（左）＋ 組數座標（右） |
| 2 | `main` | 0 | 88 | 576 | 128 | 8 | 4 | **1** | 主體：倒數／目標／提示框 |
| 3 | `foot` | 0 | 220 | 576 | 47 | 8 | 1 | 0 | 動作進度 ＋ 已完成組數 ＋ 時鐘 |

- 內容垂直範圍 **38 – 267**，重心 y ≈ 152，畫面中線 144 → 略偏下，符合「G2 舒適視區偏下」。
- 上方 38 px 完全淨空是刻意的：貼頂會逼眼睛往上飄（EvenVocab 實機回饋）。
- `main` 是唯一開 `isEventCapture` 的容器 —— 捲動事件只送給有 capture 的**文字**容器，
  影像容器收不到。所以主體區必須是文字容器且開著 capture，不然上下滑會失效。
- 三個容器高度都 ≥ `27 + 2*8 = 43`，不會長出 LVGL 捲軸（那個「角落莫名像素點」）。

### 3.3 座標表（`BIG_DIGITS = true`，評估用，預設關閉）

| ID | name | x | y | w | h | 型別 |
|---|---|---|---|---|---|---|
| 1 | `head` | 0 | 30 | 576 | 47 | text (1 行) |
| 4 | `digL` | 0 | 80 | 288 | 96 | image |
| 5 | `digR` | 288 | 80 | 288 | 96 | image |
| 2 | `main` | 0 | 180 | 576 | 47 | text (1 行) |
| 3 | `foot` | 0 | 230 | 576 | 47 | text (1 行) |

影像容器單一上限 288×144，所以 576 寬要用左右兩塊拼（同 EvenVocab 的 `bigword`）。
**畫布必須黑底白字**：G2 是亮的像素才發光，白底黑字會整塊亮成一片綠。

### 3.4 各狀態的 main 四行

```
IDLE                              WORK
┌────────────────────────────┐    ┌────────────────────────────┐
│                            │    │                            │
│          PUSH DAY          │    │        60 KG  x  8         │
│   4 EX / 16 SETS / ~38 MIN │    │                            │
│        TAP TO START        │    │      TAP = SET DONE        │ ← 3 秒後消失
└────────────────────────────┘    └────────────────────────────┘

REST（t > 10s）                    REST（t <= 10s，1 Hz 閃）
┌────────────────────────────┐    ┌────────────────────────────┐
│            1:28            │    │ ########################## │ ← 相位 A 有／相位 B 無
│ ###################        │    │            0:07            │
│                            │    │ ########################## │ ← 同上
│  BENCH PRESS  60 KG x 8    │    │  BENCH PRESS  60 KG x 8    │
└────────────────────────────┘    └────────────────────────────┘
       ↑ 進度條隨時間縮短

ALERT（1 Hz 閃，head/foot 也整條亮）  DONE
┌────────────────────────────┐    ┌────────────────────────────┐
│ ########################## │    │          PUSH DAY          │
│    >>  GO   SET 3/5  <<    │    │     16 SETS    6800 KG     │
│  BENCH PRESS  60 KG x 8    │    │       AVG REST 1:52        │
│ ########################## │    │      TAP = NEW SESSION     │
└────────────────────────────┘    └────────────────────────────┘
```

版面稿與設計論證見 [UIUX.md](UIUX.md)。

---

## 4. 計時器設計

### 4.1 為什麼不能用巢狀 `setTimeout`

EvenVocab 踩過的坑：`advance()` 裡再 `setTimeout(() => { …; advance(gen) })`，
每次轉場都新開一個 timer，並且要靠 `seq` 世代號讓過期的閉包失效。只要有一條路徑忘了 `seq++`
或忘了 `clearTimer()`，就會出現兩個 timer 同時在跑（換頁速度變兩倍）或 timer 靜默死掉。
倒數計時對這種錯誤零容忍——慢 3 秒使用者會發現，多跳一格他會抓狂。

### 4.2 這支的做法：單一心跳 + 絕對 deadline

```ts
const TICK_MS = 200
window.setInterval(tick, TICK_MS)        // 全 app 生命週期只有這一個 timer

/** 把「時間造成的狀態轉移」補到當下。心跳呼叫它，**每個輸入之前也呼叫**。 */
function catchUp(now = Date.now()) {
  if (state === 'REST'  && now >= restEndsAt)           enter('ALERT')
  if (state === 'ALERT' && now - alertFrom >= ALERT_MS) enter('WORK')
}

function tick() { catchUp(); render() }  // 內容沒變 → push() 直接 return
function tap()  { catchUp(); /* …再依 state 解讀這次點擊… */ }
```

**`catchUp()` 掛在輸入前面不是保險，是必要的**：SDK 內部用 ShadowTimers 包住 `setInterval`，
app 不在前景時會把它整個掛起（模擬器 console 可以看到 `[ShadowTimers] setInterval … queued`，
實測連續 7 分鐘一拍都沒跑）。使用者回來按下 tap 的那一刻，心跳可能還沒恢復，
這時必須先用牆鐘把狀態補正，否則 tap 會被套用在一個早就過期的狀態上。
`FOREGROUND_ENTER_EVENT` 也是直接呼叫 `tick()` 而不是 `render()`，理由相同。

所有時間狀態都是**絕對 epoch ms**，不是「剩餘毫秒」累減：

| 變數 | 意義 |
|---|---|
| `restEndsAt` | 休息應該結束的牆鐘時刻 |
| `restLeftMs` | 只有 `HOLD` 狀態用；暫停時凍結的剩餘毫秒 |
| `alertFrom` | 提示開始時刻＝原本的 `restEndsAt`（所以超休秒數是從應該結束的那刻起算，不是從被看到那刻） |
| `hintUntil` | 過渡提示字的失效時刻（不需要額外 timer） |

**這個設計順手解掉四個問題：**

1. **累積漂移** —— 每拍都用 `Date.now()` 重算 `ceil((restEndsAt - now)/1000)`，不會愈跑愈慢。
2. **節流甚至整個掛起** —— 心跳少跑只會讓畫面更新變粗；`now >= restEndsAt` 的判斷在恢復的
   下一拍（或下一次輸入）照樣成立。**倒數本身的正確性完全不依賴心跳有沒有準時跑**。
3. **切 app 再回來** —— 不需要「補算離開期間過了多久」，deadline 本來就在那。
4. **不需要世代號** —— 只有一個 timer，沒有過期閉包可言。狀態轉移全部在 `catchUp()` 裡同步完成。

實測佐證（模擬器，見 QA.md QA-09）：心跳被掛起 **7 分 19 秒**之後的第一次 tap，
`catchUp()` 一次補完 `REST → ALERT → WORK`，並誠實算出超休 `7:19` —— 沒有漏拍、沒有停在舊狀態。

### 4.3 推送頻率控制（BLE 預算）

官方影像模板明載 BLE 約 **0.5–2 s 一幀**；文字 payload 小得多，但仍不能亂推。

- `push(id, name, content)` 維護 `sent[id]`，**內容一模一樣就直接 return**，一個 byte 都不送。
- `tick` 是 5 Hz，但實際推送次數由「內容多久變一次」決定：

| 狀態 | 實際推送頻率 | 說明 |
|---|---|---|
| `IDLE` / `DONE` | ≈ 0 | 靜態畫面 |
| `WORK` | ≈ 0 | 只有進場那一次，加上 3 秒後提示消失一次 |
| `REST`（t>10s） | **≤ 1 次/秒**（只有 `main`） | 秒數每秒變一次；進度條字數變化更慢，但它在同一個容器裡 |
| `REST`（t≤10s） | **≤ 1 次/秒** | 閃爍相位 1 Hz，跟秒數同步，合併成同一次推送 |
| `ALERT` | **≤ 1 次/秒** | 只有 `main` 在閃；`head`/`foot` 是靜態的亮橫列 |
| `foot` | ≈ 1 次/分 | 時鐘只到分鐘、組數只在記錄時變 |

**上限就是 1 次/秒、且永遠只有一個容器在動**。閃爍相位刻意跟秒數對齊（同一個
`Math.floor(ms/1000)` 推導），就是為了讓兩者合併成一次推送而不是兩次。

---

## 5. 事件解析（照抄 EvenVocab 的血淚）

```ts
function eventTypeOf(envelope?: { eventType?: OsEventTypeList }): OsEventTypeList | null {
  if (!envelope) return null
  // CLICK_EVENT 是 0，protobuf 省略零值欄位 → 單擊送上來的信封裡沒有 eventType
  return envelope.eventType ?? OsEventTypeList.CLICK_EVENT
}
```

寫成 `event.sysEvent?.eventType ?? CLICK_EVENT` 會把**每一個**沒帶 `sysEvent` 的事件
（捲動、離開、音訊幀）都當成單擊 —— 在這支 app 上等於「每來一個雜訊事件就記一組」，災難。

其他規則：
- `DOUBLE_CLICK` 必須在 `CLICK` **之前**判，而且放最外層：不管從哪個信封來都要能離開。
- 單擊走 `sysEvent`、捲動走 `textEvent`，兩邊都檢查。
- 捲動只送給 `isEventCapture: 1` 的文字容器 → `main` 開著 capture。

---

## 6. 持久化策略

```
              ┌──────────────────────┐
開 app ──────►│ 讀 settings（KV→LS） │─── 沒有 ──► 用內建三份預設課表，並立刻寫回
              └──────────┬───────────┘
                         ▼
              ┌──────────────────────┐
              │ 讀 session（KV→LS）  │─── 沒有／跨日／已結束 ──► IDLE，開新的一場
              └──────────┬───────────┘
                         ▼
                 同日未完成 ──► IDLE 顯示「TAP TO RESUME  SET 2/5」
```

| 時機 | 寫什麼 |
|---|---|
| 手機頁改課表 / 換課表 | `settings` |
| 每記錄一組、撤銷、跳過 | `session`（含 `cursor` 與 `logs`） |
| 進 `DONE` | `session.endedAt`，之後 `TAP` 會清掉它 |

- 兩層寫入：`bridge.setLocalStorage` 為主（Even app 內保證可用），
  瀏覽器 `localStorage` 為備援（桌面模擬器裡只有這層，不寫就沒得驗）。
  讀取時 SDK 優先，空的才退瀏覽器。
- `bridge.setLocalStorage` **只吃字串** → 全部 `JSON.stringify`。
- 讀進來一律經過 `normalizeSettings()` 夾範圍（sets 1–20、reps 1–100、weight 0–999、rest 0–600），
  壞掉的 JSON 直接當作沒有，退回預設值。**絕不讓壞快取把 app 打死在白畫面**。
- session 判定跨日用「本地日期字串」比對，不是 24 小時 —— 半夜練完睡覺，隔天早上打開應該是新的一場。

---

## 7. 大數字（影像容器）的評估結論

**結論：`BIG_DIGITS = false` 出貨。程式碼保留、可一行打開。**

想法本身合理：倒數數字是這支 app 最需要「一眼看到」的東西，而文字容器字級不可調。
但倒數的本質是**每秒都要換一次畫面**，這跟影像容器的成本結構直接衝突：

| 項目 | 數字 | 來源 |
|---|---|---|
| BLE 影像傳輸 | **0.5–2 s / 幀** | Even 官方 image 模板的明示建議（並建議 turn-based、不要做動畫） |
| 一次倒數需要的幀數（只算最後 10 秒） | 10 幀 × 2 塊容器 = **20 次** `updateImageRawData` | 576 寬要左右拼 |
| 需要的速率 | 1 幀/秒 | 秒數就是每秒變 |

1 幀/秒的需求對上 0.5–2 s/幀的通道，最好的情況剛好打平，最壞的情況慢一倍——
**而倒數計時器慢一倍，就是壞掉**。使用者會看到數字卡在 `0:04` 好幾秒，然後跳到 `0:01`。
比起「數字小一點」，「數字不準」對這支 app 是嚴重得多的缺陷。

模擬器上量到 `updateImageRawData` 單次 4–8 ms，但**那是本機呼叫、不含 BLE**，不能拿來當真機依據
（EvenVocab README 已經標注過同一件事）。

替代方案也一併否決：
- **只在最後 3 秒用大字** → 還是 1 幀/秒，只是把風險縮到最關鍵的 3 秒，反而更糟。
- **大字只顯示 10 秒級距**（1:30 → 1:20…）→ BLE 舒服了，但最需要精確的最後 10 秒剛好沒有精度。

**採用的替代做法**：把「一眼看到」這件事從**字級**改成**發亮面積**——
全寬進度條 ＋ 週期性亮／暗切換。這兩者都只要文字容器，payload 小、1 Hz 完全撐得住，
而且在餘光裡比一個大數字更容易被察覺（周邊視覺對亮度變化與動態敏感，對細節不敏感）。
論證見 [UIUX.md §4](UIUX.md)。

`src/bigdigit.ts` 保留完整實作與 §3.3 的座標表；真機若實測 BLE 比官方數字寬裕，
把 `main.ts` 的 `BIG_DIGITS` 改成 `true` 即可，其餘不用動。

---

## 8. 渲染管線

```
tick() 或 事件
      │
      ▼
  render()  ── 依 state 算出 head / main / foot 三個字串（純函式，無副作用）
      │
      ▼
  push(id, name, content)
      │  content === sent[id] ?  ──► return（不送）
      ▼
  queue = queue.then(() => bridge.textContainerUpgrade(...))
      │
      └─ 單一 promise 佇列：保證送達順序，且不會有兩次 upgrade 交錯
```

`render()` 同時呼叫 `mirror()` 把同一份內容畫到手機頁（等寬 `<pre>`），
所以手機上看到的就是眼鏡上看到的，開發與 QA 都靠這個。

---

## 9. 排版工具（`layout.ts`）

LVGL 沒有 text-align、沒有垂直對齊，全部要自己用字元排。
寬度量測一律用 `@evenrealities/pretext` 的 `getTextWidth` / `measureTextWrap`，
不要自己假設等寬。

| 函式 | 用途 | 注意 |
|---|---|---|
| `center(line)` | 前導空白置中 | 置中後的總寬要留 1 個空白的餘裕，**填滿到容器邊會被擠成兩行並長出捲軸** |
| `row(left, mid, right)` | 一行三段對齊 | 間隔一律 `floor` 不用 `round`：`round` 會讓整行多出半個空白寬而越過安全線（實測 557px > 555px，`tools/preview.ts` 抓到的） |
| `bar(fraction)` | 全寬進度條 | 只用 `#` 一種字元，所以長度可精確計算；不混用 `.`／`-` 當底色（不同字元寬度不同會讓長度抖動） |
| `fullRow()` | 整條 `#` 橫列 | 算到 `INNER_W` 減一個字元的餘裕為止 |
| `pad4(lines)` | 補到 4 行 | 內容不足 4 行時補空行，讓每一行的 y 座標在所有狀態下**固定不動** |

`pad4` 這條是刻意的：EvenVocab 學到「內容行數一變就整塊上下跳，眼睛要一直重新對焦」。
這支的四行是**固定槽位**，第 2 行永遠是主資訊、第 4 行永遠是下一組資訊，不管當下有沒有東西。

---

## 10. 常數一覽

| 常數 | 值 | 理由 |
|---|---|---|
| `TICK_MS` | 200 | 5 Hz 足以讓相位切換看起來準時；再快只是燒 CPU（推送另有去重把關） |
| `WARN_S` | 10 | 進入 1 Hz 閃爍的門檻。10 秒夠「放下水瓶、走回架上」 |
| `ALERT_MS` | 12000 | 提示自動收斂前的持續時間。長到不會被錯過，短到不會一直遮視野 |
| `PULSE_MS` | 1000 | 閃爍半週期，刻意等於 1 秒 → 與秒數更新合併成同一次推送 |
| `HINT_MS` | 3000 | 進場提示字停留時間 |
| `MAX_REST` | 600 | 課表可設的休息上限（10 分鐘） |
| `WORK_EST_S` | 35 | 估算總時長時，一組動作本身抓 35 秒 |

---

## 11. 離線版面驗證（`tools/preview.ts`）

模擬器有兩個盲點，剛好都打在這支 app 的要害上：

1. **計時器會被掛起**（§4.2）→ `ALERT`、「最後 10 秒閃爍」這種**由時間驅動**的畫面，靠等等不到。
2. **v0.7.1 起「即使超出容器也不畫捲軸」** → **爆版在模擬器上看不出來**，但真機會長出捲軸。

所以 `screen.ts` 抽成純函式之後，另外做一支 Node 端的渲染器：把 14 個狀態（含各閃爍相位）
確定性地畫出來，並對每一行用 `pretext` 量測：

- 單行像素寬 ≤ `INNER_W - SPACE_W`（越線就是遲早會折行）
- 容器內總行數 ≤ 該容器的行數容量（超過就是真機捲軸）
- 內容 bytes < 999（模擬器 v0.7.1 起的文字容器上限）

```bash
npx esbuild tools/preview.ts --bundle --platform=node --format=esm --outfile=/tmp/preview.mjs
node /tmp/preview.mjs        # 有任何違規就 exit 1
```

這支在開發過程中抓到一個真的爆版（`row()` 用 `round` 導致 557px > 555px），
那是模擬器截圖看不出來的。
