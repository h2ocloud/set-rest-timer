# QA — 測試報告：EvenLift

> 角色：QA · 版本 0.1.0 · 2026-08-08
> 受測版本：`EvenLift.ehpk` 71,629 bytes（`com.howard.evenlift` 0.1.0）
> 環境：macOS 25.5 · `@evenrealities/evenhub-simulator` 0.7.3（automation port 9803）· Vite dev :5176
> 截圖：`shots/`（模擬器 `/api/screenshot/glasses`，576×288 RGBA PNG）

---

## 0. 先講結論

| 項目 | 結果 |
|---|---|
| 測試案例 | 20 條，**19 PASS · 1 部分驗證** |
| 開發中抓到並修掉的缺陷 | **3 個**（見 §3） |
| `npx tsc --noEmit` | 乾淨 |
| `npm run check`（14 個狀態版面量測 + 12 條資料層斷言） | 0 違規 · 0 失敗 |
| 打包 | 成功，已歸檔 `~/Documents/EvenApps/builds/EvenLift-0.1.0.ehpk` |
| **未驗證項目** | 6 項，全部誠實列在 §4 —— 主要是真機 BLE 吞吐與「餘光是否真的被抓到」 |

⚠️ **這份報告沒有真機。** 所有結果都來自官方桌面模擬器與離線量測。
模擬器 README 自己就寫了「font rendering 可能與硬體不同」「不強制影像尺寸限制」，
所以凡是牽涉 BLE 時序、字型渲染、視野感受的結論，一律標成未驗證。

---

## 1. 測試案例

圖示：✅ PASS · ⚠️ 部分驗證

| ID | 案例 | 步驟 | 預期 | 實際 | 證據 |
|---|---|---|---|---|---|
| QA-01 | 冷啟動 | 清空狀態後開 app | IDLE，載入內建 PUSH DAY，顯示 `4 EX / 15 SETS / ~31 MIN` 與 `TAP TO START` | 相符。無捲軸像素、上方留白 38px | ✅ `shots/01-idle.png` |
| QA-02 | 開始訓練 | IDLE tap | 進 WORK，顯示第一組 `BENCH PRESS / SET 1/5 / 60 KG x 8`，foot 出現過渡提示 | 相符 | ✅ `shots/02-work.png` |
| QA-03 | 過渡提示自動退場 | 停 3 秒 | foot 從 `TAP = SET DONE` 換回統計列 `EX 1/4 / SETS n/15 / 時鐘` | 相符（同時證明心跳確實在跑） | ✅ `03-rest-enter.png` → `03b-rest-calm.png` 同樣行為 |
| QA-04 | 記一組 → 自動休息 | WORK tap | 記錄一筆、cursor 前進、立刻進 REST 並開始倒數；head 變 `REST / NEXT SET 2/5` | 相符，console：`REST 120 s, ends at 2026-08-08T10:xx` | ✅ `shots/03-rest-enter.png` |
| QA-05 | 倒數與進度條 | 觀察 REST | 秒數遞減、進度條隨剩餘比例**縮短**、第 ④ 行顯示下一組動作與重量 | 相符（1:59 → 1:56，條同步變短） | ✅ `03-rest-enter.png` / `03b-rest-calm.png` |
| QA-06 | 最後 10 秒預備節奏 | 倒數進入 t ≤ 10s | 進度條退場，改成上下兩條全寬橫列以 1 Hz 亮／暗切換；**秒數本身不閃** | 相符，兩個相位都拍到 | ✅ `06-rest-warn-flash-on.png` / `07-rest-warn-flash-off.png` |
| QA-07 | 到點無聲提示 | 倒數歸零 | head/foot 整條亮、main 內兩條橫列 1 Hz 閃、中間兩行 `>> GO SET n/m <<` 與動作重量常駐 | 相符。與 REST 畫面相比發亮面積是整場最大的一次跳升 | ✅ `shots/08-alert.png` |
| QA-08 | 暫停 / 繼續 | REST 中 tap | 進 HOLD：數字旁出現 `HOLD`、進度條凍結、foot 提示 `TAP = RESUME` | 相符 | ✅ `shots/05-hold.png` |
| QA-09 | **心跳被掛起後的補正** | 讓模擬器失焦使 SDK ShadowTimers 掛起心跳，跨過休息 deadline 後再送一次 tap | 下一次輸入時一次補完 `REST → ALERT → WORK`，並以「應該結束的時刻」為基準算出超休 | 相符。心跳停了 **7 分 19 秒**，恢復後 console：<br>`REST -> ALERT … planned 10:21:48 late 439066 ms`<br>`ALERT -> WORK, over-rest 7:19` | ✅ console（§2） |
| QA-10 | 跳過休息 | REST 中下滑 | 立刻回 WORK，且該組的實際休息時間被結算進 `restMs` | 相符，foot 出現 `REST SKIPPED` | ✅ 流程中連續驗證 |
| QA-11 | 撤銷（含從 DONE） | DONE 狀態上滑 | 回到**最後一組**（不是倒數第二組），DONE 解除，該組紀錄被刪 | 修正後相符：回到 `CALF RAISE SET 3/3` | ✅ `shots/12-undo-from-done.png`（修正前為 SET 2/3，見 §3 缺陷 3） |
| QA-12 | 跳過整組 | WORK 下滑 ×14 走完 LEG DAY | cursor 逐格前進、不留紀錄，最後一格再下滑進 DONE | 相符，總結為 `0 SETS / 0 KG / AVG REST 0:00`（誠實反映什麼都沒記） | ✅ `shots/11-done-skipped.png` |
| QA-13 | 整份完成的總結 | 記滿 15 組 | DONE：課表名、總組數、總訓練量、平均休息、總時長 | 相符：`15 SETS / 4420 KG / AVG REST 0:46 / 15:36` | ✅ `shots/09-done.png` |
| QA-14 | 續跑（app 完全重啟） | 訓練到一半，殺掉模擬器與 dev server 後重開 | IDLE 顯示 `TAP TO RESUME` 與 `RESUME AT EX 1 SET 2`，tap 後接續同一場 | 相符。證明 `bridge.setLocalStorage` 的 session 真的落地了 | ✅ `shots/04-idle-resume.png` |
| QA-15 | 離線 / 零外部相依 | 掃描 production bundle | 無任何對外網址、無 XHR/WebSocket/sendBeacon | 相符。唯一的 `fetch(` 是 Vite 的 modulepreload polyfill（同源、且本版單一 chunk 不會觸發），不是應用程式碼 | ✅ §2 指令 |
| QA-16 | 版面不爆版（含模擬器測不到的捲軸） | `npm run check` | 14 個狀態（含各閃爍相位）每一行像素寬 ≤ 555px、容器行數不超額、內容 < 999 bytes | 0 違規。**開發中曾抓到 557px 越線**，見 §3 缺陷 1 | ✅ §2 輸出 |
| QA-17 | 壞資料不打死 app | 餵 `sets:999 / reps:-4 / weight:"abc" / rest:99999 / 中文名稱` | 夾到合法範圍、名稱濾成 ASCII、活躍課表 id 不存在時退回第一份 | 相符：`{sets:20, reps:1, weight:0, rest:600, name:"BENCH-PRESS"}` | ✅ 資料層斷言 |
| QA-18 | 型別檢查 | `npx tsc --noEmit` | 無輸出、exit 0 | 相符 | ✅ |
| QA-19 | 打包 | `npx evenhub pack app.json dist -o EvenLift.ehpk` | 產出 .ehpk 並可歸檔 | 71,629 bytes，已複製到 `~/Documents/EvenApps/builds/EvenLift-0.1.0.ehpk` | ✅ |
| QA-20 | 手機 companion 頁 | 開啟 webview | 課表分頁、可編輯表格（動作／組／次／KG／休息）、控制鈕、眼鏡鏡像；有進行中場次時課表分頁鎖定 | **渲染全部相符**（含分頁鎖定變灰）。但**互動未實測**：模擬器自動化 API 只能對眼鏡送手勢，沒有 webview 輸入端點；改用 AppleScript 驅動又被 macOS 輔助取用權限擋掉 | ⚠️ `shots/10-companion.png` + §4 |

---

## 2. 關鍵佐證

### QA-09 心跳被掛起後仍然正確（這支 app 最重要的一條）

模擬器 console 顯示 SDK 把 `setInterval` 收進自己的 ShadowTimers：

```
[ShadowTimers] setInterval id=1 delay=200ms queued (queue=1)
```

app 不在前景時這個心跳會被**整個掛起**（不是變慢，是完全不跑）。實測畫面在
`REST 0:17` 停格 28 秒不動，期間一行 log 都沒有。

恢復後的第一個輸入，`catchUp()` 一次把時間差補完：

```
[evenlift] REST -> ALERT at 2026-08-08T10:29:07.234Z planned 2026-08-08T10:21:48.106Z late 439066 ms
[evenlift] ALERT -> WORK, over-rest 7:19
```

**這正是「絕對 deadline + 每次輸入先補正」要達到的效果**：
心跳停了 7 分 19 秒，狀態機沒有停在舊狀態、沒有漏掉任何一次轉移，
超休數字也是從「應該結束的時刻」起算而不是從恢復的那刻起算。

心跳正常運作時的延遲：

```
[evenlift] REST 3 s, ends at 2026-08-08T10:30:27.488Z
[evenlift] REST -> ALERT at 2026-08-08T10:30:28.295Z planned 10:30:27.488Z late 807 ms
```

807 ms 的延遲來自模擬器對心跳的部分節流（理論值應 < 200 ms）。
真機上這個數字取決於前景狀態與 BLE，**未驗證**。

### QA-15 零外部相依

```bash
$ grep -oE "https?://[a-zA-Z0-9./_-]+" dist/assets/*.js | grep -viE "w3\.org|schema|localhost"
（無輸出）

$ grep -oE "fetch\(|XMLHttpRequest|new WebSocket|navigator\.sendBeacon" dist/assets/*.js | sort | uniq -c
   1 fetch(
```

那一個 `fetch(` 出現在 `function e(x){if(x.ep)return;x.ep=!0;const r=t(x);fetch(x.href,r)}` ——
Vite 的 modulepreload polyfill，抓的是自己的 preload link（同源），而本版只有一個 chunk、
沒有 modulepreload link，實際不會執行。**應用程式碼裡一次 network 都沒有。**

### QA-16 離線版面量測（`npm run check`）

```
14 個狀態渲染完成，版面違規 0 項

--- 資料層 ---
  ok    無設定 → 內建三份課表
  ok    壞資料夾到合法範圍  {"name":"BENCH-PRESS","sets":20,"reps":1,"weight":0,"rest":600}
  ok    非 ASCII 名稱被濾掉  DAY / BENCH-PRESS
  ok    活躍課表 id 不存在時退回第一份
  ok    游標走完整份課表  15 / 15
  ok    游標序號不重複
  ok    prevCursor 在起點停住
  ok    prevCursor 跨動作往回
  ok    總結：組數
  ok    總結：訓練量 = Σ 次數×重量  7200
  ok    總結：時長取 endedAt - startedAt  1260000
  ok    總結：平均休息只算有休過的  124

資料層檢查 0 項失敗
```

**為什麼需要這一層而不是只看模擬器**：模擬器有兩個盲點剛好都打在這支 app 上——
(1) 計時器會被掛起，`ALERT` 與「最後 10 秒閃爍」這種由時間驅動的畫面靠等等不到；
(2) 模擬器 v0.7.1 起「即使超出容器也不畫捲軸」，所以**爆版在模擬器截圖上看不出來**，
但真機會長出那個「角落莫名像素點」。

---

## 3. 開發中抓到並修掉的缺陷

| # | 缺陷 | 怎麼發現的 | 修法 |
|---|---|---|---|
| 1 | `row()` 用 `Math.round` 算間隔，`DIP / SET 1/3` 這一行算出 **557px**，越過 555px 安全線（再多一點就會被 LVGL 折行 → 右側捲軸） | `tools/preview.ts` 的像素斷言。**模擬器截圖完全看不出來** | 間隔一律改 `Math.floor`，並在回傳前多加一道 `getTextWidth(line) <= budget` 把關 |
| 2 | 心跳 `setInterval` 在 `settings` 還在 `await` 時就啟動，`tick()` 會撞到 undefined；且 SDK 掛起心跳時，使用者的 tap 會被套用在早就過期的狀態上 | 讀 code 時發現前者；後者是模擬器停格 7 分鐘後 tap 的行為推出來的 | 心跳改到開機流程最後才啟動；抽出 `catchUp()`，**每個輸入與 `FOREGROUND_ENTER` 之前都先呼叫** |
| 3 | 從 DONE 上滑撤銷會退到**倒數第二組**（`CALF RAISE SET 2/3`），並刪錯紀錄 | QA-11 模擬器實測 | DONE 的 cursor 停在最後一組（沒有下一格可指），語意與訓練中不同 → 撤銷目標改成 `state === 'DONE' ? cursor : prevCursor(cursor)` |

另外，`console.log` 的一個順序錯誤（在 `enterWork()` 把 `alertFrom` 歸零之後才讀它，導致超休印成 0）也在寫的當下就修掉了。

---

## 4. 未驗證項目（誠實列出）

| # | 沒驗到什麼 | 為什麼 | 風險與現況 |
|---|---|---|---|
| U-1 | **真機 BLE 吞吐** | 手上沒有 G2 | `BIG_DIGITS`（影像大字）的否決是根據**官方 image 模板明載的 0.5–2 s/幀**加上推論，不是實測。模擬器量到的 `updateImageRawData` 是本機呼叫、不含 BLE，不能拿來當依據。出貨走文字層路線，風險低；若真機實測 BLE 寬裕，`main.ts` 改一行即可啟用 |
| U-2 | **「不盯著也會注意到」是否成立** | 這是知覺問題，模擬器是桌面視窗，不是掛在視野裡的波導片 | 整份無聲提示設計的核心假設（周邊視覺對發亮面積與節奏敏感）只有理論依據。**只有 Howard 戴著在健身房才知道**。畫面確實照設計切換這件事已驗（QA-06/07） |
| U-3 | **LVGL 捲軸（角落像素點）** | 模擬器 v0.7.1 起明確不畫捲軸 | 只能靠 QA-16 的離線像素／行數斷言擋。所有容器高度都用 `行數×27 + 2×padding + 4`，理論上有餘裕，但真機未證 |
| U-4 | **手機 companion 的互動**（編課表、增刪動作、START/RESET 按鈕） | 模擬器自動化 API 只有 `/api/input` 對眼鏡送手勢，沒有 webview 輸入端點；改用 AppleScript 驅動被 macOS 輔助取用權限擋掉（`-25211`） | 渲染已驗（`10-companion.png` 顯示三個分頁、四個動作的值都正確、有場次時分頁變灰鎖定）；底下的資料層（正規化、夾範圍、持久化資料結構）由 QA-17 的斷言覆蓋。**中間那層 DOM 事件接線未實測** |
| U-5 | **雙擊離開 app** | 模擬器支援 `double_click`，但 `shutDownPageContainer` 之後的行為與真機不同（模擬器不會真的關 app），驗了也不代表真機 | 事件解析路徑與 EvenVocab 完全相同（已上線驗證過），風險低 |
| U-6 | **`isWearing` 的真實行為** | 模擬器的裝置狀態是寫死的（`isWearing:true, batteryLevel:100`，README 明載 hardcoded） | 本版沒有任何行為依賴它，只在開機 log 印出來當環境佐證。`batteryLevel` 依約定不顯示 |

### 已知限制（不是 bug，是設計或平台的邊界）

1. **無法保證提示不被錯過。** 沒有喇叭、沒有震動的裝置上這是物理事實。設計上只能把機率壓低
   （大面積 + 1 Hz 節奏 + 持續 12 秒），並讓錯過之後可恢復、可見（超休計數）。
2. **休息倒數在 app 被切走時仍然走。** 這是刻意的（休息時間本來就在流逝），但如果使用者
   切走去接一通 10 分鐘的電話，回來會看到一個很大的超休數字——那是誠實的，不是錯誤。
3. **同一天只保留一場 session。** 跨日或按 RESET 就丟掉，沒有歷史紀錄（SA.md N-7）。
4. **模擬器的字型渲染與真機不同**（README 明載），所以截圖裡的字寬只能當作近似；
   真正的寬度判準是 `pretext` 的量測值。
5. **測試過程中曾用縮短的休息秒數**（3 s / 20 s）來把 ALERT 塞進模擬器的短暫喚醒視窗。
   渲染路徑與正式課表（120 s）完全相同——差別只有 `restEndsAt` 的數值。
   正式課表的 REST 畫面另外有 `03-rest-enter.png` / `03b-rest-calm.png` 兩張為證。

---

## 5. 重現步驟

```bash
cd ~/Projects/code_private/EvenLift
npm install

# 靜態檢查 + 14 個狀態的版面量測 + 12 條資料層斷言
npm run check

# 開發／模擬器
npm run dev                                                    # :5176
npx evenhub-simulator http://localhost:5176 --automation-port 9803

# 自動化
curl http://127.0.0.1:9803/api/screenshot/glasses -o x.png
curl http://127.0.0.1:9803/api/console
curl -X POST http://127.0.0.1:9803/api/input -H 'Content-Type: application/json' -d '{"action":"click"}'
#                                     action ∈ up | down | click | double_click   ← 欄位名是 action，不是 type

# 打包
npx evenhub pack app.json dist -o EvenLift.ehpk
```

⚠️ 模擬器踩雷：
- 心跳只在視窗有焦點時跑。多支 app 同時開模擬器會互搶焦點 → 倒數看起來「停住」，
  **那是模擬器限制，不是 app 的 bug**（QA-09 已證明狀態機是對的）。
- 改容器幾何（`BIG_DIGITS`、座標）之後 HMR 不會重建容器，`createStartUpPageContainer` 會回 `1`，
  必須**完全重開模擬器**。
- 送手勢的 JSON 欄位是 `{"action": …}`；用 `{"type": …}` 會回
  `missing field 'action'`。
