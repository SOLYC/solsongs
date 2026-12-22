import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  resolve: {dedupe: ['react', 'react-dom']},
  // admin.html: trang quan tri nhan vien, tach bundle khoi trang khach
  build: {outDir: 'dist', rollupOptions: {input: ['index.html', 'admin.html']}},
  server: {port: 5180, proxy: {'/api': 'http://127.0.0.1:8787'}},
});
