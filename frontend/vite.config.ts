import { lstatSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

import { researchReportUrl } from './src/projectLinks.ts'

const reportFile = new URL(`./public${researchReportUrl}`, import.meta.url)

function reportSize() {
  const file = lstatSync(reportFile, { throwIfNoEntry: false })
  return file?.isFile() && file.size > 0 ? file.size : null
}

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'cloudcast-public-report',
      configureServer(server) {
        server.middlewares.use((request, response, next) => {
          const pathname = request.url?.split('?')[0]
          if (!pathname?.startsWith('/documents/') || (pathname === researchReportUrl && reportSize() !== null)) {
            return next()
          }
          response.statusCode = 404
          response.setHeader('Content-Type', 'text/plain; charset=utf-8')
          response.end('Document not found')
        })
      },
    },
  ],
  define: { __CLOUDCAST_REPORT_BYTES__: JSON.stringify(reportSize()) },
  build: { manifest: true },
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:5000',
      },
    },
  },
})
