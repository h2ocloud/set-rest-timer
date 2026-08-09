# SD — 系統設計：EvenLift

> 角色：SD · 版本 0.2.0 · 2026-08-08
> v0.1.0 → v0.2.0 的差異全部是**移除**，砍掉什麼與為什麼見 [SA.md §5](SA.md)。

---

## 1. 架構總覽

```
┌──────────────────────── 手機（Even app WebView）──────────────────────────┐
│                                                                          │
│   index.html ──► src/main.ts                                             │
│                    │                                                     │
│                    ├─ settings.ts   restSeconds + lang（KV ↔ localStorage）│
│                    ├─ i18n.ts       zh-TW / en 兩份字串表 + 語言解析        │
│                    ├─ screen.ts     純函式：狀態快照 → 三個字串            │
│                    ├─ layout.ts     LVGL 排版（pretext 量測像素寬）        │
│                    └─ companion.ts  手機頁：秒數/語言選擇器 + 眼鏡鏡像      │
│                    │                                                     │
│                    ▼                                                     │
│              even_hub_sdk bridge                                         │
└────────────────────┬─────────────────────────────────────────────────────┘
                     │ BLE
                     ▼
        ┌────────────────────────────┐
        │  G2 眼鏡  576 × 288 · 16 階綠 │
        │  head / main / foot 三個文字容器 │
        └────────────────────────────┘
```

### 模組職責

| 檔案 | 職責 | v0.1.0 → v0.2.0（行） |
|---|---|---|
| `main.ts` | 狀態機、心跳、事件、容器 | 485 → **241** |
| `screen.ts` | 純函式：`Snapshot → View` | 144 → **92**（六個狀態 → 三個） |
| `layout.ts` | `center` / `row` / `bar` / `fullRow` / `padLines` / `mmss` | 124 → **124**（未動，只改註解） |
| `settings.ts` | 一個設定值的讀寫與正規化 | 取代 `workout.ts`：300 → **82** |
| `companion.ts` | 手機頁 | 203 → **97**（表格編輯器 → 秒數選擇器） |
| ~~`bigdigit.ts`~~ | — | 70 → **0**（刪除，見 §6） |
| **合計** | | **1 326 → 636（−52%）** |

v0.3.0 只加一個模組：`i18n.ts`（兩份字串表 + `t()` + 語言解析）。
`screen.ts` 的 `Snapshot` 多一個 `lang` 欄位，其餘模組只是改成從 `t()` 取字。
**語言不進狀態機**——它不影響任何轉移、幾何或時間常數，只決定 `View` 裡的字。

---

## 2. 狀態機（塌下來之後）

### 2.1 三個狀態

```
              tap（我做完一組了）
      ┌──────────────────────────────────┐
      │                                  ▼
 ┌─────────┐                        ┌─────────┐
 │  READY  │◄──── tap（我要上場了）──│  REST   │
 │ 等你 tap │                        │ 倒數中   │
 └─────────┘                        └─────────┘
      ▲                                  │
      │                                  │ now ≥ restEndsAt
      │  now - restEndsAt ≥ 12s          ▼
      │  （沒被理會 → 記下超休）      ┌─────────┐
      └──────────────────────────────│  ALERT  │
                    tap（我要上場了）  │ 到點提示 │
                                     └─────────┘
```

| 狀態 | 行為契約 |
|---|---|
| `READY` | **沒有任何時鐘在跑**。畫面：`TAP WHEN SET DONE`（＋超休數字，如果上一次提示沒被理會） |
| `REST` | 有一個絕對 deadline 在跑。畫面：倒數秒數 ＋ 進度條；最後 10 秒轉成 1 Hz 夾框閃 |
| `ALERT` | deadline 已過，視覺升壓到最大。12 秒沒被理會就自己收，並把超休起點記下來 |

### 2.2 為什麼是三個，不是兩個

`ALERT` 看起來可以併進 `REST`（同一個 deadline，只是換一組像素）。**沒有這樣做**，因為
`REST` 的「平靜 → 預備」是純畫面切換（同一個行為契約，只是版面不同），而 deadline
是一條真正的行為邊界：過了它之後，**時間開始累積成一個會被記下來的數字**，而且多了一條
「12 秒後自動離開」的時間驅動轉移。把它藏進 render 只會讓 `catchUp()` 少一行、
讓 QA 少一個可以斷言的名字——那是湊數字，不是簡化。

被砍掉的三個狀態（`IDLE` / `HOLD` / `DONE`）不是併進來的，是**連同它們背後的功能一起消失**
（SA.md C-3 / C-6 / C-7）。

### 2.3 事件與轉移表

| 事件 | `READY` | `REST` | `ALERT` |
|---|---|---|---|
| **tap** | → `REST`（`restEndsAt = now + restSeconds×1000`，`overFrom = 0`） | → `READY`（`overFrom = 0`） | → `READY`（`overFrom = 0`） |
| **雙擊** | `shutDownPageContainer(1)` | 同左 | 同左 |
| **上／下滑** | **不改變狀態**，只 `tick()` 補畫面 | 同左 | 同左 |
| `now ≥ restEndsAt` | — | → `ALERT` | — |
| `now - restEndsAt ≥ 12s` | — | —（會先經過 `ALERT`） | → `READY`，`overFrom = restEndsAt` |
| `FOREGROUND_ENTER` | `tick()` | `tick()` | `tick()` |

**tap 只有一個語意方向：換下一段。** 主動線上使用者只會用到 `READY --tap--> REST`，
因為到點提示 12 秒後自己收——所以**一組一個 tap** 就能走完全場，`REST/ALERT --tap--> READY`
是「我提早上場」的捷徑（它同時取代了 v0.1.0 的下滑＝跳過休息）。

### 2.4 為什麼上下滑「不做事但仍然 `tick()`」

砍掉上下滑之後，最省事的寫法是直接 `return`。沒有這樣寫，因為**滑動是一個真實的輸入，
代表人正在看畫面**——而心跳可能已經被 SDK 掛起好幾分鐘，畫面停在舊的一幀。
`tick()` 會先 `catchUp()` 再重繪，成本是零（內容沒變就不推送），
效果是「使用者摸了觸控板，畫面就是當下的」。順帶讓 QA 有辦法在**不改變狀態**的前提下
取到每一個畫面（見 QA.md §3）。

### 2.5 誤觸的代價

| 誤觸 | 後果 | 怎麼救 |
|---|---|---|
| `READY` 誤觸 tap | 開始一段不想要的倒數 | 再 tap 一下就回 `READY` |
| `REST` 誤觸 tap | 這次休息提早結束 | 再 tap 一下重新開始一段完整倒數 |
| `ALERT` 誤觸 tap | 提示提早收掉 | 無所謂，本來 12 秒後也會收 |
| 漏掉一次 tap | 狀態沒變 | 再 tap 一次 |

**沒有任何一種誤觸會留下錯誤資料**——因為沒有資料了（SA.md C-3/C-4）。
這就是為什麼 v0.1.0 的「上滑＝撤銷」可以整條刪掉。

---

## 3. 容器佈局

### 3.1 幾何常數

```ts
SCREEN_W = 576         // G2 顯示寬
LINE_H   = 27          // LVGL 行高，不可調
PAD      = 8           // 容器內距
INNER_W  = 560         // 576 - 2×8

boxHeight(n) = n × 27 + 2 × PAD + 4
```

那個 `+4` 不留的話會少算一行，內容被擠到折行 → 右側長出捲軸（**「角落莫名像素點」的真身**）。

### 3.2 座標表

| 容器 | id | x | y | w | h | 行數 | capture | 內容 |
|---|---|---|---|---|---|---|---|---|
| `head` | 1 | 0 | 60 | 576 | 47 | 1 | 0 | 平常**空的**；`ALERT` 時整條亮起 |
| `main` | 2 | 0 | 114 | 576 | 101 | 3 | 1 | 三個固定槽位 |
| `foot` | 3 | 0 | 220 | 576 | 47 | 1 | 0 | `REST m:ss` ＋ 時鐘；`ALERT` 時整條亮起 |

三塊佔 60..267，288 高還有 21 px 餘裕。**整組往下壓**是因為 G2 舒適視區偏下。

`head` 平常留白是刻意的：**「上面突然多出一條亮帶」本身就是訊號**，
不需要先擦掉舊內容再畫新的。

`main` 是唯一 `isEventCapture: 1` 的容器——事件只送給有 capture 的文字容器。

### 3.3 main 的三個槽位

```
① 只放閃爍橫列（平靜時空著）
② 「現在該做什麼」——唯一必須讀到的一行，永遠在同一個 y（147..174）
③ 次要資訊——進度條 / 閃爍橫列 / 超休
```

②③ 的位置在三個狀態下都不變，眼睛不用重新對焦（EvenVocab 的教訓）。
① 平常空著，它的存在只是為了讓 ② 不會被閃爍橫列往下推。

| 狀態 | ① | ② | ③ |
|---|---|---|---|
| `READY` | （空） | `TAP WHEN SET DONE` | `REST OVER +1:40`（或空） |
| `REST` t>10s | （空） | `1:28` | 進度條 `####…`（遞減） |
| `REST` t≤10s | 全寬橫列（1 Hz 閃） | `0:07` | 全寬橫列（同相位） |
| `ALERT` | 全寬橫列（1 Hz 閃） | `>>   GO   <<` | 全寬橫列（同相位） |

---

## 4. 計時器設計（原封不動保留）

### 4.1 單一心跳 + 絕對 deadline

```ts
const TICK_MS = 200
window.setInterval(tick, TICK_MS)        // 全 app 生命週期只有這一個 timer

/** 把「時間造成的狀態轉移」補到當下。心跳呼叫它，**每個輸入之前也呼叫**。 */
function catchUp(now = Date.now()) {
  if (state === 'REST'  && restEndsAt > 0 && now >= restEndsAt)  state = 'ALERT'
  if (state === 'ALERT' && now - restEndsAt >= ALERT_MS) {
    overFrom = restEndsAt                // 超休從「應該結束的那刻」起算，不是從恢復那刻
    state = 'READY'
  }
}

function tick() { catchUp(); render() }  // 內容沒變 → push() 直接 return
function tap()  { catchUp(); /* …再依 state 決定往哪走… */ }
```

**`catchUp()` 掛在輸入前面不是保險，是必要的**：SDK 內部用 ShadowTimers 包住 `setInterval`，
app 不在前景時會把它整個掛起（模擬器 console 的 `[ShadowTimers] setInterval … queued`；
v0.1.0 實測連續 7 分 19 秒一拍都沒跑，本版在模擬器上再次重現）。
使用者回來按下 tap 的那一刻，心跳可能還沒恢復，這時必須先用牆鐘把狀態補正。
`FOREGROUND_ENTER_EVENT` 直接呼叫 `tick()` 而不是 `render()`，理由相同。

所有時間狀態都是**絕對 epoch ms**：

| 變數 | 意義 |
|---|---|
| `restEndsAt` | 休息應該結束的牆鐘時刻。**同時也是 `ALERT` 的起點**——v0.1.0 另外有一個 `alertFrom`，兩者永遠相等，砍掉一個 |
| `overFrom` | 超休起算時刻（＝被忽略掉的那個 `restEndsAt`）。0 ＝ 沒有超休 |

v0.1.0 的 `restTotalMs` / `restLeftMs` / `restStartedAt` / `hintUntil` / `hintText` 全部消失：
總長度改讀 `settings.restSeconds`（設定值就是總長度），`restLeftMs` 是 `HOLD` 專用（狀態已砍），
`restStartedAt` 是為了算 `SetLog.restMs`（紀錄已砍），hint 見 SA.md C-10。
**狀態變數從 8 個變成 2 個。**

### 4.2 推送頻率控制（BLE 預算）

官方影像模板明載 BLE 約 **0.5–2 s 一幀**；文字 payload 小得多，但仍不能亂推。

- `push(id, name, content)` 維護 `sent[id]`，**內容一模一樣就直接 return**，一個 byte 都不送。
- `tick` 是 5 Hz，實際推送次數由「內容多久變一次」決定：

| 狀態 | 實際推送頻率 | 說明 |
|---|---|---|
| `READY` | ≈ 0 | 靜態（超休數字 10 秒才跳一次） |
| `REST` t>10s | **≤ 1 次/秒**（只有 `main`） | 秒數每秒變一次；進度條在同一個容器裡 |
| `REST` t≤10s | **≤ 1 次/秒** | 閃爍相位 1 Hz，跟秒數同步，合併成同一次推送 |
| `ALERT` | **≤ 1 次/秒** | 只有 `main` 在閃；`head`/`foot` 是靜態的亮橫列 |
| `foot` | ≈ 1 次/分 | 時鐘只到分鐘 |

**上限就是 1 次/秒、且永遠只有一個容器在動。** 閃爍相位刻意跟秒數對齊
（同一個 `Math.floor(ms/1000)` 推導），就是為了讓兩者合併成一次推送而不是兩次。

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
（捲動、離開、音訊幀）都當成單擊 —— 在這支 app 上等於「每來一個雜訊事件就重開一次倒數」。

其他規則：
- `DOUBLE_CLICK` 必須在 `CLICK` **之前**判，而且放最外層：不管從哪個信封來都要能離開。
- 單擊走 `sysEvent`、捲動走 `textEvent`，兩邊都檢查。
- 捲動只送給 `isEventCapture: 1` 的文字容器 → `main` 開著 capture。

---

## 6. 大數字（影像容器）：維持否決，並刪掉死碼

v0.1.0 的結論是 `BIG_DIGITS = false` 出貨、程式碼保留可一行打開。
v0.2.0 **把整條路徑刪掉**（`src/bigdigit.ts`、開關、兩個 image 容器、第二套座標表）。

理由分兩層：

1. **否決的依據沒有變。** 倒數的本質是每秒換一次畫面，而官方 image 模板明載 BLE
   **0.5–2 s 一幀**並建議 turn-based、不要做動畫。1 幀/秒的需求對上這條通道，
   最好剛好打平、最壞慢一倍——**倒數慢一倍就是壞掉**（使用者看到數字卡在 `0:04`
   好幾秒然後跳到 `0:01`）。簡化之後版面確實變空了，但**「版面有空間」從來不是原本的否決理由**，
   所以它也不構成重新評估的理由。要翻案只能靠真機 BLE 實測，而手上沒有真機。
2. **保留死碼的代價是實的。** 那個開關讓 `main.ts` 裡每一個幾何常數都要寫成
   `BIG_DIGITS ? a : b`、讓 SD 要維護兩套座標表、讓 `render()` 要分岔。
   為了一條永遠是 `false` 的路徑付這些，在一個以「刪東西」為主題的版本裡說不過去。
   實作完整留在 git 歷史（`git show cc9e2aa:src/bigdigit.ts`），要復活隨時拿得回來。

---

## 7. 渲染管線

```
tick() 或 事件
      │
      ▼
  render()  ── viewFor({ state, now, restSeconds, restEndsAt, overFrom })
      │        純函式，無副作用 → head / main / foot 三個字串
      ▼
  push(id, name, content)
      │  content === sent[id] ?  ──► return（不送）
      ▼
  queue = queue.then(() => bridge.textContainerUpgrade(...))
      │
      └─ 單一 promise 佇列：保證送達順序，不會有兩次 upgrade 交錯
```

`render()` 同時呼叫 companion 把同一份內容畫到手機頁（等寬 `<pre>`），
所以手機上看到的就是眼鏡上看到的。

---

## 8. 排版工具（`layout.ts`，未改）

| 函式 | 用途 | 眉角 |
|---|---|---|
| `center(line)` | 前導空白置中 | 置中後總寬**必須留至少一個空白的餘裕**，填滿到容器邊會被 LVGL 擠成兩行 → 捲軸 |
| `row(l, m, r)` | 一行三段 | 間隔一律 `Math.floor`；`round` 會多出半個空白寬而越過安全線（v0.1.0 實測 557px > 555px） |
| `bar(f)` | 進度條 | 只用 `#` 一種字元，長度才能精確計算；混用不同寬度字元會讓條長隨進度抖動 |
| `fullRow()` | 全寬亮橫列 | 製造發亮面積用 |
| `padLines(lines, 3)` | 補滿到固定行數 | 中間空行一定要留（那是槽位）；尾端空行省下來不送 |
| `mmss(ms)` | `m:ss` / `h:mm:ss` | |
| `clockText(d)` | `HH:MM` | 只到分鐘——會動的東西會偷走本來要給倒數的注意力 |

寬度一律問 `@evenrealities/pretext`（精確重現 LVGL 的 advance width 與折行），
**不要假設等寬**——眼鏡字型是比例字型。

---

## 9. 常數一覽

| 常數 | 值 | 在哪 | 為什麼是這個值 |
|---|---|---|---|
| `TICK_MS` | 200 | `main.ts` | 5 Hz 心跳；推送去重讓它不會變成 5 次/秒的 BLE |
| `ALERT_MS` | 12 000 | `main.ts` | 提示持續時間。一閃即逝等於沒有提示；但一直亮著會遮視野 |
| `WARN_S` | 10 | `screen.ts` | 進入 1 Hz 閃爍的門檻。此時進度條已短到看不出變化 |
| `PULSE_MS` | 1 000 | `screen.ts` | 閃爍半週期，**刻意等於 1 秒** → 與秒數更新合併成同一次推送 |
| `OVER_STEP_MS` | 10 000 | `screen.ts` | 超休顯示級距。秒級跳動＝在 `READY` 每秒推一次，而且他正要上場扛重量 |
| `REST_MIN/MAX/DEFAULT` | 10 / 600 / 90 | `settings.ts` | 下限不是 0：0 秒的倒數＝按下去就立刻叫你，那是壞掉不是設定 |
| `MAIN_LINES` | 3 | `screen.ts` | 三個固定槽位 |

---

## 10. 離線版面驗證（`tools/preview.ts`）

`npm run check` ＝ `tsc --noEmit` + 12 個畫面的像素／行數／bytes 斷言
+ 7 條設定層斷言 + 5 條狀態機斷言。

為什麼需要這一層而不是只看模擬器——模擬器有兩個盲點剛好都打在這支 app 上：

1. **計時器會被掛起**，`ALERT` 與「最後 10 秒閃爍」這種由時間驅動的畫面靠等是等不到的。
2. **模擬器 v0.7.1 起「即使超出容器也不畫捲軸」**，所以爆版在模擬器截圖上看不出來，
   但真機會長出那個角落像素點。

狀態機的兩條時間邊（`REST→ALERT`、`ALERT→READY`）在這裡用一個與 `main.ts` 同構的
`catchUp()` 斷言，包含「心跳掛起 7 分 19 秒後一次補完」這條——它是本專案最重要的行為。
