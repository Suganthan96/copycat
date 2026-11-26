import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { spawn, type ChildProcess } from 'node:child_process'
import { networkInterfaces } from 'node:os'

// `npm run dev` also starts the movement relay (server/server.ts, port 8787) and restarts it
// when its code changes. The browser talks to it through /ws on the same address as the site.
function gameServer(): Plugin {
  let child: ChildProcess | null = null
  return {
    name: 'copycat-game-server',
    apply: 'serve',
    configureServer(server) {
      if (process.env.NO_GAME_SERVER) return
      child = spawn('npx', ['tsx', 'watch', '--clear-screen=false', 'server/server.ts'], { stdio: 'inherit', env: process.env })
      const stop = () => { child?.kill(); child = null }
      server.httpServer?.once('close', stop)
      process.once('exit', stop)
    },
  }
}

// tells the lobby this computer's Wi-Fi address, for the invite link
function lanAddress(): Plugin {
  return {
    name: 'copycat-lan-address',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__lan', (_req, res) => {
        const ip = Object.entries(networkInterfaces()).filter(([n]) => /^(en|eth|wl|Wi-Fi)/i.test(n))
          .flatMap(([, a]) => a ?? []).find(a => a.family === 'IPv4' && !a.internal)?.address
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ origin: ip ? `http://${ip}:${server.config.server.port}` : null }))
      })
    },
  }
}

// cross-origin isolation: lets Zama's encryption use several threads
const headers = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' }

export default defineConfig({
  plugins: [react(), gameServer(), lanAddress()],
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['@zama-fhe/sdk', '@fhevm/sdk'] },   // keep their workers and WASM files where they expect them
  server: {
    port: 5173,
    headers,
    host: true,                                     // friends on the same Wi-Fi can open your LAN address
    allowedHosts: ['.trycloudflare.com'],           // friends elsewhere: `cloudflared tunnel --url http://localhost:5173` gives an https link
    proxy: { '/ws': { target: `ws://localhost:${process.env.RELAY_PORT ?? 8787}`, ws: true } },
  },
  preview: { headers },
})
