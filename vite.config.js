import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    fs: {
      deny: [
        '.env',
        '.env.*',
        '.npmrc',
        '.yarnrc.yml',
        '*.{crt,pem,key,p12,pfx,cer,der}',
        '**/.git/**',
        '**/.multi8/**',
        '*.sqlite',
        '*.sqlite-*',
        '*.vault',
      ],
    },
    proxy: {
      '/api': 'http://127.0.0.1:3001',
      '/mcp': 'http://127.0.0.1:3001',
    },
  },
});
