# QA — 測試報告：EvenLift

> 角色：QA · 版本 0.2.0 · 2026-08-08
> 環境：macOS 15.5 · `@evenrealities/evenhub-simulator` 0.7.2 · vite dev `:5176` · automation `:9803`

---

## 0. 先講結論

| 項目 | 結果 |
|---|---|
| `npx tsc --noEmit` | **乾淨** |
| `npm run check`（12 畫面 × 像素／行數／bytes ＋ 7 設定層 ＋ 5 狀態機斷言） | **0 違規 / 0 失敗** |
| 模擬器：三個狀態、四個提示相位全部取到實拍 | **通過** |
| 狀態機：兩條時間驅動的邊 | **通過**（含心跳掛起後補正，見 QA-05） |
| 零外部請求 | **通過** |
| 打包 `EvenLift.ehpk` | **67 807 bytes** |
| 真機驗證 | **無**（手上沒有 G2；未驗項見 §5） |

**v0.1.0 的 17 條案例砍到 12 條**：被砍掉的功能對應的案例是**移除**，不是留著標「N/A」。
對照表在 §4。

---

## 1. 測試案例

| # | 案例 | 對應 | 方法 | 結果 |
|---|---|---|---|---|
| QA-01 | 冷啟動進 `READY`，畫面顯示 `TAP WHEN SET DONE` 與設定的休息長度 | US-2 | 模擬器 `shots/01-ready.png` | **通過**。log `[evenlift] ready. rest = 90 s` |
| QA-02 | `READY` tap → 進 `REST`，倒數從設定值開始 | US-2 | 模擬器 `/api/input click` → `shots/02-rest-calm.png` | **通過**。log `REST 90 s, ends at …T11:46:25.693Z`；3 秒後畫面 `1:28` |
| QA-03 | `REST` 階段 A：進度條隨時間縮短，秒數在固定 y | US-3 | `shots/02-rest-calm.png` ＋ `npm run check` 的 1:28 / 0:44 / 0:11 三格 | **通過** |
| QA-04 | `REST` 階段 B（t ≤ 10s）：秒數上下兩條橫列 1 Hz 閃，秒數本身不閃 | US-3 | `shots/03-rest-warn-on.png` / `04-rest-warn-off.png` | **通過**。兩張只差上下兩條橫列，`0:08`/`0:07` 位置不動 |
| QA-05 | **心跳被掛起後，下一個輸入把狀態補正** | US-11 | 模擬器 console，見 §2 | **通過**。一次 `catchUp()` 補完 `REST→ALERT→READY` |
| QA-06 | deadline 到點 → `ALERT`，head/foot 常亮 + main 兩條 1 Hz 閃 | US-3 | `shots/05-alert-on.png` / `06-alert-off.png` | **通過**。log `REST -> ALERT … late 281 ms` |
| QA-07 | `ALERT` 12 秒沒被理會 → 自動回 `READY`，並記下超休 | US-3 | console + `shots/07-ready-over.png` | **通過**。畫面 `REST OVER +1:40` |
| QA-08 | `REST` / `ALERT` tap → 回 `READY`，且**不**記超休 | US-6 | `/api/input click` | **通過**。log `-> READY by tap, over 0:00` |
| QA-09 | 上／下滑**不改變狀態**，但會把畫面補到當下 | §5.4 | 送 `up` + `down` 後截圖與 console | **通過**。狀態仍是 `REST`，無狀態轉移 log；且見 §2 的 swipe 觸發補正 |
| QA-10 | 休息秒數設定會反映到眼鏡與手機兩邊 | US-12 | 改 `REST_DEFAULT` 重載（8 s / 3 s / 90 s 三種）→ 眼鏡 foot 與 companion 同步 | **部分通過**。眼鏡端與鏡像已驗；**點按手機預設鈕**的 DOM 事件未實測（見 §5 U-3） |
| QA-11 | 壞掉／舊版設定不會把 app 打死 | R-6 | `npm run check` 設定層斷言 | **通過**。v1 課表格式、`'abc'`、`-5`、`99999` 全部退回合法值 |
| QA-12 | 版面不爆（LVGL 捲軸／999 bytes 上限） | R-6 | `npm run check` 逐行像素與行數量測 | **通過**。12 個畫面 0 違規 |
| QA-13 | 零外部相依 | US-9 | `grep` 打包產物，見 §3 | **通過** |

---

## 2. 關鍵佐證

### QA-05 心跳被掛起後仍然正確（這支 app 最重要的一條）

模擬器 console 顯示 SDK 把 `setInterval` 收進自己的 ShadowTimers：

```
[ShadowTimers] setInterval id=2 delay=200ms queued (queue=2)
```

app 不在前景時這個心跳會被**整個掛起**（不是變慢，是完全不跑）。本版實測到兩次：

**(a) 畫面停格。** `REST` 開始後 3 秒截圖是 `1:27`，再等 25 秒截圖仍是 `1:26` ——
25 秒內只跑了一拍，之後一行 log 都沒有。

**(b) 下一個輸入一次補完所有轉移。** 停格 28.5 秒之後送一個 tap：

```
1786189165145  [evenlift] ALERT -> READY, unattended, over-rest from 2026-08-08T11:38:56.664Z
1786189165151  [evenlift] REST 3 s, ends at 2026-08-08T11:39:28.150Z
```

第一行是 `catchUp()` 在 tap 被解讀**之前**把 `REST → ALERT → READY` 兩條邊一次補完
（deadline 是 `11:38:56.664`，tap 是 `11:39:25.145`，晚了 28.5 秒），
第二行才是這個 tap 本身的效果。**如果沒有 `catchUp()`，這個 tap 會被套用在一個
28 秒前就該離開的狀態上。**

心跳活著時的延遲：

```
1786189340879  [evenlift] REST -> ALERT at 2026-08-08T11:42:20.877Z planned 11:42:20.596Z late 281 ms
```

281 ms（另一次量到 87 ms），理論值 < 200 ms，差額來自模擬器對心跳的部分節流。
真機上這個數字取決於前景狀態與 BLE，**未驗證**。

### QA-07 / QA-09 超休與滑動補正（同一段 log 同時證明兩件事）

`ALERT` 從 `11:42:20.877` 開始，`ALERT_MS = 12 s` → 若心跳活著應在 `11:42:32` 左右自動收斂。
實際上心跳又睡著了，什麼都沒發生。等到 **91 秒後送出一個上滑**：

```
1786189431912  [evenlift] ALERT -> READY, unattended, over-rest from 2026-08-08T11:42:20.596Z
```

- **超休語意正確**：起點是 `restEndsAt`（`11:42:20.596`），不是提示開始、也不是恢復那一刻。
- **上滑確實只做 `tick()`**：它沒有產生任何自己的狀態轉移 log，但觸發了 `catchUp()` 的那一條。
  這正是 SD.md §2.4 保留 `tick()` 的理由，在真實環境裡被用到了。

隨後截圖（`shots/07-ready-over.png`）顯示 `REST OVER +1:40` —— 10 秒級距、放在 ③、
主行仍然是 `TAP WHEN SET DONE`。

### QA-08 tap 掉提示不記超休

```
1786189499791  [evenlift] -> READY by tap, over 0:00
```

在 `REST` 中 tap（尚未到點）→ `over 0:00`，`overFrom` 保持 0，下一個 `READY` 畫面第 ③ 行是空的。
語意：人已經回來了，`REST OVER +0:00` 只是噪音。

### QA-13 零外部相依

```bash
$ grep -oE "https?://[a-zA-Z0-9./_-]+" dist/assets/*.js | grep -viE "w3\.org|schema|localhost"
（無輸出）

$ grep -oE "fetch\(|XMLHttpRequest|new WebSocket|navigator\.sendBeacon" dist/assets/*.js | sort | uniq -c
   1 fetch(
```

那一個 `fetch(` 在 `function e(r){if(r.ep)return;r.ep=!0;const x=n(r);fetch(r.href,x)}` ——
Vite 的 modulepreload polyfill，抓的是自己的 preload link（同源），
而本版只有一個 chunk、沒有 modulepreload link，實際不會執行。**應用程式碼裡一次 network 都沒有。**

### QA-11 / QA-12 離線量測（`npm run check`）

```
12 個畫面渲染完成，版面違規 0 項

--- 設定層 ---
  ok    無設定 → 預設 90 秒
  ok    版號一律標成 2
  ok    舊 v1 課表格式讀進來 → 退回預設
  ok    太小夾到下限  10
  ok    太大夾到上限  600
  ok    非數字退回預設
  ok    小數四捨五入

--- 狀態機 ---
  ok    過了 deadline → ALERT
  ok    還沒到 deadline → 留在 REST
  ok    心跳掛起 7:19 後一次補完 REST→ALERT→READY
  ok    超休從應該結束的那刻起算
  ok    提示未滿 12 秒不收斂

設定層／狀態機檢查 0 項失敗
```

**為什麼需要這一層而不是只看模擬器**：模擬器有兩個盲點剛好都打在這支 app 上——
(1) 計時器會被掛起，由時間驅動的畫面靠等是等不到的；
(2) 模擬器 v0.7.1 起「即使超出容器也不畫捲軸」，所以**爆版在模擬器截圖上看不出來**，
但真機會長出那個「角落莫名像素點」。

---

## 3. 怎麼在心跳會睡著的模擬器上取到每一個畫面

這一版新增的「上下滑只 `tick()` 不改狀態」意外地成為 QA 的主要工具：
它是**唯一一個能在不改變狀態的前提下強制重繪**的輸入。取畫面的配方：

| 想要的畫面 | 配方 |
|---|---|
| `READY` | 開 app 直接截圖 |
| `REST` 階段 A | tap → 等 3 秒 → 截圖 |
| `REST` 階段 B 兩個相位 | 把 `REST_DEFAULT` 暫時設成 8 秒 → tap（立刻就在階段 B）→ 每隔 1 秒送一次上滑 + 截圖，相位自然交替 |
| `ALERT` 兩個相位 | 同上，等過 deadline 再每隔 1 秒送上滑 + 截圖 |
| `READY` + 超休 | 同上，等 deadline 過 90 秒後送一次上滑（`catchUp()` 會補完 `ALERT→READY`）→ 截圖 |

⚠️ 兩個實作上的坑：
- **截圖要比輸入慢一拍**：`render()` 之後容器更新是非同步走 bridge 的，
  輸入後立刻截圖會拍到上一幀。中間隔 1 秒。
- 兩次輸入若落在同一秒內，閃爍相位不會變（相位由 `Math.floor(now/1000)%2` 推導），
  截出來會是兩張一樣的圖。要隔 ≥1 秒。

測試用的 `REST_DEFAULT`（3 秒 / 8 秒）在收工前已改回 **90 秒**，
`npm run check` 的 `無設定 → 預設 90 秒` 斷言就是防這件事忘記改回來。

---

## 4. 砍掉的案例（對照 v0.1.0）

**這些案例是移除，不是標成「不適用」留著。** 對應的功能已經不存在（SA.md §5）。

| v0.1.0 案例 | 砍掉的原因 |
|---|---|
| 選課表 / 換課表 / 課表被鎖定 | 課表系統整個砍掉（C-1） |
| 編輯動作名稱、組數、次數、重量 | 同上 |
| 記錄一組後 cursor 前進 / 跨動作前進 | `cursor` 不存在了（C-3） |
| 上滑撤銷、從 DONE 撤銷、撤銷後總結正確 | 沒有紀錄可撤（C-3 / C-4） |
| 下滑跳過這一組 | 手勢砍掉（C-5） |
| `HOLD` 暫停／繼續、暫停中的剩餘秒數凍結 | 狀態砍掉（C-6） |
| `DONE` 總結：組數 / 訓練量 / 時長 / 平均休息 | 總結砍掉（C-3） |
| session 續跑、跨日丟棄、RESET | 持久化砍掉（C-8） |
| `BIG_DIGITS` 影像容器評估 | 死碼刪除（C-9） |
| 非 ASCII 動作名稱被濾掉 | 眼鏡上不再顯示任何使用者輸入的字串（C-11） |

v0.1.0 的缺陷 #3（「從 DONE 上滑撤銷會退到倒數第二組」）**不需要回歸測試**，
因為產生它的兩個東西（`DONE` 狀態與撤銷）都不存在了。這是簡化帶來的實質收益之一。

---

## 5. 未驗證項目（誠實列出）

| # | 沒驗到什麼 | 為什麼 | 風險與現況 |
|---|---|---|---|
| U-1 | **真機顯示與 BLE 吞吐** | 手上沒有 G2 | 全部走文字容器、上限 1 次/秒且只有一個容器在動，比 v0.1.0 更省（少了一行內容）。風險低 |
| U-2 | **「不盯著也會注意到」是否成立** | 這是知覺問題，模擬器是桌面視窗，不是掛在視野裡的波導片 | 整份無聲提示設計的核心假設只有理論依據。**只有 Howard 戴著在健身房才知道**。畫面確實照設計切換已驗（QA-04 / QA-06） |
| U-3 | **手機 companion 的點擊互動**（五個預設鈕、自訂秒數輸入、TAP 按鈕） | 模擬器自動化 API 只有 `/api/input` 對眼鏡送手勢，沒有 webview 輸入端點；AppleScript 驅動被 macOS 輔助取用權限擋掉 | 渲染已驗（`08-companion.png`：預設鈕 `1:30` 高亮、輸入框 `90`、鏡像同步、狀態徽章 `READY`）；底下的 `clampRest` / `normalizeSettings` 由 QA-11 覆蓋。**中間那層 DOM 事件接線未實測**（與 v0.1.0 同樣的限制，但這一版要接的線從 4 種欄位 × N 列變成 6 顆按鈕） |
| U-4 | **LVGL 捲軸（角落像素點）** | 模擬器 v0.7.1 起明確不畫捲軸 | 只能靠 QA-12 的離線像素／行數斷言擋。容器高度都用 `行數×27 + 2×padding + 4`，理論上有餘裕，真機未證 |
| U-5 | **雙擊離開 app** | 模擬器不會真的關 app，驗了也不代表真機 | 事件解析路徑與 EvenVocab／v0.1.0 完全相同（已上線驗證過），且本版沒有動它。風險低 |
| U-6 | **`FOREGROUND_ENTER` 的真實時機** | 模擬器不會產生真實的前景／背景切換 | `catchUp()` 的正確性不依賴它（QA-05 用一般輸入就證明了同一條路徑）。它只是讓回前景時早一點重繪 |
| U-7 | **升級路徑：裝置上有 v0.1.0 的舊 key** | 模擬器是乾淨的 WebView | 新版讀 `evenlift.settings.v2`，舊 key 不會被讀到。`normalizeSettings` 對 v1 格式退回預設值已由 QA-11 斷言（餵 `{version:1, routines:[]}` → 90 秒），但**真機上「舊 app 換新 app」的實際情形未走過** |

### 已知限制（不是 bug，是設計或平台的邊界）

1. **無法保證提示不被錯過。** 沒有喇叭、沒有震動的裝置上這是物理事實。
   設計上只能把機率壓低（大面積 + 1 Hz 節奏 + 持續 12 秒），並讓錯過之後可見（超休計數）。
2. **休息倒數在 app 被切走時仍然走。** 這是刻意的（休息時間本來就在流逝）。
   切走去接一通 10 分鐘的電話，回來會看到一個很大的超休數字——那是誠實的，不是錯誤。
3. **app 被完全殺掉重開會回到 `READY`，正在跑的倒數不會續跑。** 這是 C-8 的取捨：
   一個使用者已經無法信任的倒數，不該假裝還在跑。切到別的 app 再回來**不受影響**
   （WebView 還活著，只有計時器被掛起，由 `catchUp()` 處理）。
4. **模擬器的字型渲染與真機不同**（README 明載），截圖裡的字寬只能當近似；
   真正的寬度判準是 `pretext` 的量測值。
5. **模擬器心跳只在視窗有焦點時跑**，而且即使用 AppleScript 把視窗拉到最前也不一定恢復。
   這**不是 app 的 bug**（QA-05 已證明狀態機是對的），但它決定了 §3 那套取畫面的方法。

---

## 6. 重現步驟

```bash
cd ~/Projects/code_private/EvenLift
npm install

# 靜態檢查 + 12 個畫面的版面量測 + 12 條設定層／狀態機斷言
npm run check

# 開發／模擬器
npm run dev                                                    # :5176
npx evenhub-simulator http://localhost:5176 --automation-port 9803

# 自動化
curl http://127.0.0.1:9803/api/screenshot/glasses -o x.png
curl http://127.0.0.1:9803/api/screenshot/webview  -o y.png
curl http://127.0.0.1:9803/api/console
curl -X POST http://127.0.0.1:9803/api/input -H 'Content-Type: application/json' -d '{"action":"click"}'
#                                     action ∈ up | down | click | double_click   ← 欄位名是 action，不是 type

# 打包
npx evenhub pack app.json dist -o EvenLift.ehpk
```

⚠️ 收工時**只關自己的 port**：
```bash
for p in $(pgrep -f "evenhub-simulator http://localhost:5176 --automation-port 9803"); do kill $p; done
```
不要用 `pkill -f vite` 或 `pkill -f evenhub-simulator` —— 同一台機器上可能有別的 session
在跑別的 app（本次收工時 `:5175/:9802` 上就有另一支 EvenInvoice，未受影響）。

其他模擬器踩雷：
- 改容器幾何之後 HMR 不會重建容器，`createStartUpPageContainer` 會回 `1`，必須**完全重開模擬器**。
- 送手勢的 JSON 欄位是 `{"action": …}`；用 `{"type": …}` 會回 `missing field 'action'`。

---

## 7. 截圖清單

| 檔案 | 畫面 |
|---|---|
| `shots/01-ready.png` | `READY` — `TAP WHEN SET DONE` / `REST 1:30` |
| `shots/02-rest-calm.png` | `REST` 階段 A — `1:28` + 遞減進度條 |
| `shots/03-rest-warn-on.png` | `REST` 階段 B — `0:08`，上下夾框亮 |
| `shots/04-rest-warn-off.png` | `REST` 階段 B — `0:07`，夾框暗（秒數位置不動） |
| `shots/05-alert-on.png` | `ALERT` — 四條全寬亮帶 + `>> GO <<` |
| `shots/06-alert-off.png` | `ALERT` — 閃爍相位暗，head/foot 仍常亮 |
| `shots/07-ready-over.png` | `READY` + `REST OVER +1:40`（提示沒被理會） |
| `shots/08-companion.png` | 手機頁：五個預設鈕、自訂秒數、TAP、眼鏡鏡像 |

---

## 附錄 A — v0.3.0 雙語驗證（2026-08-09）

> 環境：`evenhub-simulator` 0.7.3 · vite dev `:5176` · automation `:9803`（zh）／`:9804`（en）
> 本版**只動字串與語言解析**，狀態機、幾何、時間常數與手勢完全未改，
> 所以 §1 的 QA-01..QA-13 沒有重跑，只補雙語相關的案例。

### A.1 案例與結果

| # | 案例 | 方法 | 結果 |
|---|---|---|---|
| I-1 | 12 個畫面 **× 2 種語言**逐行像素／折行／bytes 量測 | `npm run check` | **通過**。24 張 0 違規 |
| I-2 | 眼鏡端字串只含 ASCII 可見字元與中日韓字（缺字會整行消失） | `npm run check` 逐字檢查 8 條字串 | **通過** |
| I-3 | 中文 UI 在模擬器實拍：待機／倒數／最後 10 秒／到點提示 | `?lang=zh` + 自動化連拍 | **通過**（4 張，見 A.2） |
| I-4 | 英文 UI 在模擬器實拍：同上四個畫面 | `?lang=en` + 自動化連拍 | **通過**（4 張，見 A.2） |
| I-5 | 舊設定（只有 `restSeconds`）讀進來不掉值、語言退回 `auto` | `npm run check` 設定層斷言 | **通過** |
| I-6 | `zh-TW` / `zh-Hant-TW` / `zh` → 中文；其餘語言標籤 → 英文 | `npm run check` 語言斷言 | **通過** |
| I-7 | 打包產物同時含兩種語言、且仍然零外部請求 | `grep` `dist/assets/*.js` | **通過**。中英字串各 1 份；外部 URL 0 筆 |
| I-8 | 手機頁兩種語言的實際排版（含說明段落、語言選擇器） | `/api/screenshot/webview` → `shots/09-companion-zh.png` / `10-companion-en.png` | **通過**。英文說明長 1.6 倍仍在同一欄寬內自然斷行，沒有橫向捲動 |
| I-9 | 手機頁 `AUTO / 中文 / EN` 三顆按鈕**點下去**會切換 | — | **未驗**。模擬器的自動化只能對眼鏡送手勢，點不到 webview（同 §5 U-3）。已驗的是三種語言解析結果都能正確渲染 |
| I-10 | 真機（G2）上的中文字寬與折行 | — | **未驗**。手上沒有 G2；pretext 的量測與模擬器渲染都只是近似 |

### A.2 送審截圖（`~/Documents/EvenApps/store/EvenLift/`，皆為 576×288）

| 檔案 | 畫面 | 眼鏡上的字 |
|---|---|---|
| `zh-01.png` / `en-01.png` | `READY` 待機 | `做完一組 點一下` / `TAP WHEN SET DONE`（底列 `休息 1:30` / `REST 1:30`） |
| `zh-02.png` / `en-02.png` | `REST` 階段 A | `1:26` + 遞減進度條 |
| `zh-03.png` / `en-03.png` | `REST` 階段 B | `0:09` / `0:10` + 上下夾框（閃爍亮相位） |
| `zh-04.png` / `en-04.png` | `ALERT` 到點 | `>> 開始 <<` / `>> GO <<` + 四條全寬亮帶 |

### A.3 取圖方法上的一個新坑

閃爍是 1 Hz，**單張截圖有一半機率拍到暗相位**——第一輪 zh 的「最後 10 秒」連兩張都是暗的
（`up` 之間隔 3 秒，但中間夾了一次截圖的傳輸時間，實際變成 4 秒，同相位）。
改成在兩個窗內**連拍**（每 0.7 秒一張、共 9 + 8 張）再挑亮的那張，一次就取到。
判斷亮暗不必開圖：亮相位多了兩條 `#` 橫列，PNG 檔案大小差將近一倍（zh 4.9 KB → 8.8 KB）。
