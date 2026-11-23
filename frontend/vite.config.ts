import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { spawn, type ChildProcess } from 'node:child_process'

// `npm run dev` also starts the online game server (server/server.ts, port 8787) and restarts it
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

export default defineConfig({
  plugins: [react(), gameServer()],
  server: {
    port: 5173,
    host: true,                                     // friends on the same Wi-Fi can open your LAN address
    proxy: { '/ws': { target: 'ws://localhost:8787', ws: true } },
  },
})
