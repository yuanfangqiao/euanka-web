import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import path from 'path';
import { fileURLToPath, URL } from 'node:url'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [vue()],
  server: {
    proxy: {
      '/inference': {
        // target: 'http://192.168.0.104:3000',
        target: 'http://192.168.0.105:8380',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/inference/, ''),
        // 强制设置请求头
        headers: {
          Origin: 'http://192.168.0.105:8380' // 伪装成同源请求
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
