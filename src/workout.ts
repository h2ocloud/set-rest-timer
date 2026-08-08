/**
 * 課表與訓練場次的資料層。
 *
 * 這支 app **沒有後端、沒有網路**：課表就在這支手機上，計時器在前端跑。
 * 所以這個檔案只做三件事：型別、內建預設課表、以及 KV 讀寫。
 *
 * `bridge.setLocalStorage` 只吃字串 → 全部走 JSON.stringify。
 * SDK KV 為主（Even app 內保證可用），瀏覽器 localStorage 為備援
 * （桌面模擬器裡只有這層，不寫就沒得驗）。
 */

export interface Exercise {
  /** 眼鏡上顯示的名稱。眼鏡字型沒有特殊符號 → 只用英數字與空白 */
  name: string
  sets: number
  reps: number
  /** 公斤，0 = 自體重 */
  weight: number
  /** 這個動作做完一組之後休息幾秒 */
  rest: number
}

export interface Routine {
  id: string
  name: string
  exercises: Exercise[]
}

export interface Settings {
  version: 1
  routines: Routine[]
  activeRoutineId: string
  /** 台灣健身房是公斤制；欄位留著但 UI 不給切（見 SA.md N-12） */
  units: 'kg'
}

export interface SetLog {
  ex: number
  set: number
  reps: number
  weight: number
  at: number
  /** 這組之後實際休了多久（含超休）。還沒休完就是 0 */
  restMs: number
}

export interface Cursor {
  ex: number
  set: number
}

export interface Session {
  version: 1
  routineId: string
  routineName: string
  startedAt: number
  endedAt: number | null
  /** 永遠指向「接下來要做的那一組」，不是剛做完的那一組 */
  cursor: Cursor
  logs: SetLog[]
  /** 本地日期字串，用來判斷是不是同一天的場次 */
  day: string
}

// ---------- 內建預設課表 ----------

/**
 * 開箱即用：沒有任何設定的情況下也能直接開始練。
 * 名稱一律英數字（眼鏡字型限制），重量是常見的起始值，Howard 可以在手機頁改。
 */
export const DEFAULT_ROUTINES: Routine[] = [
  {
    id: 'push',
    name: 'PUSH DAY',
    exercises: [
      { name: 'BENCH PRESS', sets: 5, reps: 8, weight: 60, rest: 120 },
      { name: 'OVERHEAD PRESS', sets: 4, reps: 8, weight: 35, rest: 90 },
      { name: 'DIP', sets: 3, reps: 10, weight: 0, rest: 90 },
      { name: 'TRICEP PUSHDOWN', sets: 3, reps: 12, weight: 25, rest: 60 },
    ],
  },
  {
    id: 'pull',
    name: 'PULL DAY',
    exercises: [
      { name: 'DEADLIFT', sets: 3, reps: 5, weight: 100, rest: 180 },
      { name: 'BARBELL ROW', sets: 4, reps: 8, weight: 50, rest: 120 },
      { name: 'LAT PULLDOWN', sets: 3, reps: 12, weight: 45, rest: 90 },
      { name: 'BICEP CURL', sets: 3, reps: 12, weight: 15, rest: 60 },
    ],
  },
  {
    id: 'leg',
    name: 'LEG DAY',
    exercises: [
      { name: 'SQUAT', sets: 5, reps: 5, weight: 80, rest: 180 },
      { name: 'ROMANIAN DL', sets: 3, reps: 10, weight: 60, rest: 120 },
      { name: 'LEG PRESS', sets: 3, reps: 12, weight: 120, rest: 90 },
      { name: 'CALF RAISE', sets: 3, reps: 15, weight: 40, rest: 45 },
    ],
  },
]

export const LIMITS = {
  sets: [1, 20],
  reps: [1, 100],
  weight: [0, 999],
  rest: [0, 600],
} as const

/** 估算一組動作本身要花的秒數（總時長預估用） */
export const WORK_EST_S = 35

// ---------- 正規化：壞資料絕不能把 app 打死在白畫面 ----------

function clamp(n: unknown, lo: number, hi: number, fallback: number): number {
  const v = Math.round(Number(n))
  if (!Number.isFinite(v)) return fallback
  return Math.min(hi, Math.max(lo, v))
}

/** 眼鏡字型只保得住 ASCII；其餘字元在真機上會整個不見，寧可在這裡就濾掉 */
export function sanitizeName(raw: unknown): string {
  const s = String(raw ?? '').toUpperCase().replace(/[^A-Z0-9 +\-/.]/g, ' ')
  return s.replace(/\s+/g, ' ').trim().slice(0, 22) || 'EXERCISE'
}

function normalizeExercise(raw: any): Exercise {
  return {
    name: sanitizeName(raw?.name),
    sets: clamp(raw?.sets, LIMITS.sets[0], LIMITS.sets[1], 3),
    reps: clamp(raw?.reps, LIMITS.reps[0], LIMITS.reps[1], 10),
    weight: clamp(raw?.weight, LIMITS.weight[0], LIMITS.weight[1], 0),
    rest: clamp(raw?.rest, LIMITS.rest[0], LIMITS.rest[1], 90),
  }
}

function normalizeRoutine(raw: any, i: number): Routine {
  const exercises = Array.isArray(raw?.exercises) ? raw.exercises.map(normalizeExercise) : []
  return {
    id: String(raw?.id ?? `r-${i}`),
    name: sanitizeName(raw?.name) || `ROUTINE ${i + 1}`,
    exercises: exercises.length ? exercises : [normalizeExercise(null)],
  }
}

export function normalizeSettings(raw: any): Settings {
  const routines: Routine[] = Array.isArray(raw?.routines) && raw.routines.length
    ? raw.routines.map(normalizeRoutine)
    : DEFAULT_ROUTINES.map(r => ({ ...r, exercises: r.exercises.map(e => ({ ...e })) }))
  const active = routines.some(r => r.id === raw?.activeRoutineId) ? String(raw.activeRoutineId) : routines[0].id
  return { version: 1, routines, activeRoutineId: active, units: 'kg' }
}

// ---------- 課表計算 ----------

export function totalSets(r: Routine): number {
  return r.exercises.reduce((n, e) => n + e.sets, 0)
}

/** 預估總時長（秒）：每組固定成本 + 每組後的休息（最後一組不休） */
export function estimateSeconds(r: Routine): number {
  let s = 0
  r.exercises.forEach(e => { s += e.sets * (WORK_EST_S + e.rest) })
  return Math.max(0, s - (r.exercises.at(-1)?.rest ?? 0))
}

/** 回傳 null 代表整份做完了 */
export function nextCursor(r: Routine, c: Cursor): Cursor | null {
  const ex = r.exercises[c.ex]
  if (!ex) return null
  if (c.set + 1 < ex.sets) return { ex: c.ex, set: c.set + 1 }
  if (c.ex + 1 < r.exercises.length) return { ex: c.ex + 1, set: 0 }
  return null
}

/** 已經在第一組就停在原地（不回傳 null，避免使用者不小心退出訓練） */
export function prevCursor(r: Routine, c: Cursor): Cursor {
  if (c.set > 0) return { ex: c.ex, set: c.set - 1 }
  if (c.ex > 0) return { ex: c.ex - 1, set: Math.max(0, r.exercises[c.ex - 1].sets - 1) }
  return { ex: 0, set: 0 }
}

// ---------- 場次統計 ----------

export interface Summary {
  sets: number
  volume: number
  /** 毫秒 */
  duration: number
  /** 毫秒；沒有任何休息紀錄時為 0 */
  avgRest: number
}

export function summarize(s: Session, endedAt = Date.now()): Summary {
  const volume = s.logs.reduce((v, l) => v + l.reps * l.weight, 0)
  const rests = s.logs.filter(l => l.restMs > 0)
  return {
    sets: s.logs.length,
    volume,
    duration: Math.max(0, (s.endedAt ?? endedAt) - s.startedAt),
    avgRest: rests.length ? rests.reduce((v, l) => v + l.restMs, 0) / rests.length : 0,
  }
}

// ---------- 持久化 ----------

const SETTINGS_KEY = 'evenlift.settings.v1'
const SESSION_KEY = 'evenlift.session.v1'

/** 只吃字串的 KV，跟 SDK bridge 的形狀一致 */
export interface Kv {
  setLocalStorage(key: string, value: string): Promise<boolean>
  getLocalStorage(key: string): Promise<string>
}

export function today(): string {
  const d = new Date()
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
}

async function readRaw(kv: Kv, key: string): Promise<string> {
  let raw = ''
  try {
    raw = (await kv.getLocalStorage(key)) ?? ''
  } catch {
    raw = ''
  }
  if (!raw) {
    try {
      raw = localStorage.getItem(key) ?? ''
    } catch {
      raw = ''
    }
  }
  return raw
}

async function writeRaw(kv: Kv, key: string, value: string): Promise<void> {
  try {
    await kv.setLocalStorage(key, value)
  } catch {
    /* SDK 不可用（桌面瀏覽器）就只留下面那份 */
  }
  try {
    localStorage.setItem(key, value)
  } catch {
    /* 配額滿了也不該讓訓練中斷 */
  }
}

export async function loadSettings(kv: Kv): Promise<Settings> {
  const raw = await readRaw(kv, SETTINGS_KEY)
  if (!raw) return normalizeSettings(null)
  try {
    return normalizeSettings(JSON.parse(raw))
  } catch {
    return normalizeSettings(null)
  }
}

export function saveSettings(kv: Kv, s: Settings): Promise<void> {
  return writeRaw(kv, SETTINGS_KEY, JSON.stringify(s))
}

/** 只回傳「今天的、還沒結束的」場次；其餘一律當作沒有 */
export async function loadSession(kv: Kv): Promise<Session | null> {
  const raw = await readRaw(kv, SESSION_KEY)
  if (!raw) return null
  try {
    const s = JSON.parse(raw) as Session
    if (!s || s.version !== 1 || !Array.isArray(s.logs)) return null
    if (s.day !== today()) return null
    if (s.endedAt) return null
    return s
  } catch {
    return null
  }
}

export function saveSession(kv: Kv, s: Session): Promise<void> {
  return writeRaw(kv, SESSION_KEY, JSON.stringify(s))
}

export function clearSession(kv: Kv): Promise<void> {
  return writeRaw(kv, SESSION_KEY, '')
}

export function newSession(r: Routine): Session {
  return {
    version: 1,
    routineId: r.id,
    routineName: r.name,
    startedAt: Date.now(),
    endedAt: null,
    cursor: { ex: 0, set: 0 },
    logs: [],
    day: today(),
  }
}
