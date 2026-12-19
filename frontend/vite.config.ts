import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const target = loadEnv(mode, process.cwd(), 'OJ_').OJ_API_PROXY
  return {
    server: { proxy: target ? { '/api': { target, changeOrigin: true } } : undefined },
    plugins: [vue()],
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    test: {
      environment: 'jsdom',
      css: true,
      environmentOptions: { jsdom: { pretendToBeVisual: true } },
    },
  }
})
