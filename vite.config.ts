import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import path from 'path';
import { fileURLToPath, URL } from 'node:url'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [vue()],
  server: {
    proxy: {
      '/api': {
        target: 'http://192.168.0.102:3000',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
        // 强制设置请求头
        headers: {
          Origin: 'http://192.168.0.102:3000' // 伪装成同源请求
        }
      }
    }
  },
  resolve: {
    alias: {
      // '@': path.resolve(__dirname, './src')
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  },

  assetsInclude: ['**/*.onnx'], // 包含 .onnx 文件
  
})
