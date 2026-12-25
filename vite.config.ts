import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { REPO } from './shared/links'

// Only the packaged app gets a strict policy; the dev server needs inline scripts for hot reload.
// wolfpack-file is where the files a room shows come from (electron/media.ts), and data and blob
// are what a 3D model carries inside it. None of them leads out of this computer; the pictures of
// notices (electron/updates.ts) come from the repository.
// The page a phone opens gets its policy from the server that hands it out (electron/phone/server.ts).
const csp: Plugin = {
  name: 'csp',
  apply: 'build',
  transformIndexHtml: (html, ctx) => (ctx.path.endsWith('phone.html') ? html :
    html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: wolfpack-file: https://raw.githubusercontent.com/${REPO}/; media-src wolfpack-file:; connect-src 'self' data: blob: wolfpack-file:; font-src 'self' data:" />`)),
}

export default defineConfig({
  plugins: [react(), csp],
  base: './',
  build: { outDir: 'out/renderer', emptyOutDir: true, rollupOptions: { input: { index: 'index.html', phone: 'phone.html' } } },
})
