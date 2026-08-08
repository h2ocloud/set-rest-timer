/**
 * 大數字倒數（影像容器）—— **預設不啟用**，評估結論見 docs/SD.md §7。
 *
 * 文字容器沒有字級（`TextContainerProperty` 只有 x/y/w/h/border/padding/id/name/capture/content，
 * LVGL 行高固定 27 px），想把倒數畫大只剩影像容器這條路。
 *
 * 為什麼最後沒有用它出貨：倒數的本質是每秒換一次畫面，而官方 image 模板明載
 * **BLE 約 0.5–2 s 一幀**並建議 turn-based、不要做動畫。1 幀/秒 的需求對上這條通道，
 * 最好剛好打平、最壞慢一倍 —— 而倒數計時器慢一倍就是壞掉。
 * 「一眼看到」改用發亮面積（全寬進度條 + 週期閃爍）達成，那只需要文字容器。
 *
 * 程式碼保留：真機若實測 BLE 比官方數字寬裕，把 main.ts 的 BIG_DIGITS 改成 true 即可。
 */

/** 影像容器單一上限 288×144 → 576 寬要左右兩塊拼（接縫實測看不出來） */
export const DIG_LEFT_W = 288
export const DIG_RIGHT_W = 288
export const DIG_W = DIG_LEFT_W + DIG_RIGHT_W
export const DIG_H = 96
export const DIG_Y = 80

const MAX_PX = 88
const MIN_PX = 40
const FONT = (px: number) => `700 ${px}px ui-monospace, "SF Mono", Menlo, Consolas, monospace`

function fitFontSize(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): number {
  for (let px = MAX_PX; px > MIN_PX; px -= 4) {
    ctx.font = FONT(px)
    if (ctx.measureText(text).width <= maxWidth) return px
  }
  return MIN_PX
}

async function toPng(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob: Blob = await new Promise((resolve, reject) => {
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png')
  })
  return new Uint8Array(await blob.arrayBuffer())
}

/**
 * 把一段文字（`1:28` / `GO`）畫成 576×96 的橫幅，再切成左右兩半。
 *
 * **黑底白字**：G2 是亮的像素才發光，白底黑字會整塊亮成一片綠。
 */
export async function renderBigText(text: string): Promise<[Uint8Array, Uint8Array]> {
  const full = document.createElement('canvas')
  full.width = DIG_W
  full.height = DIG_H
  const ctx = full.getContext('2d')
  if (!ctx) throw new Error('2d canvas context unavailable')

  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, DIG_W, DIG_H)
  ctx.fillStyle = '#fff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = FONT(fitFontSize(ctx, text, DIG_W - 32))
  ctx.fillText(text, DIG_W / 2, DIG_H / 2)

  const halves = ([[0, DIG_LEFT_W], [DIG_LEFT_W, DIG_RIGHT_W]] as const).map(([offset, w]) => {
    const half = document.createElement('canvas')
    half.width = w
    half.height = DIG_H
    half.getContext('2d')!.drawImage(full, -offset, 0)
    return half
  })
  const [left, right] = await Promise.all(halves.map(toPng))
  return [left, right]
}
