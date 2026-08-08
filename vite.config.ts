import { defineConfig } from 'vite'

// EvenLift 沒有任何後端：課表存本機、計時器在前端跑，所以這裡不需要 proxy。
// port 固定 5176（5173/5174/5175 給其他同時在跑的 Even app），避免搶埠。
export default defineConfig({
  server: { host: true, port: 5176, strictPort: true },
  build: { target: 'esnext' },
})
