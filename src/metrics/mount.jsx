import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/inter/300.css'
import '@fontsource/inter/400.css'
import './metrics.css'
import { MetricsApp } from './MetricsApp.jsx'

export function mountMetrics(el, { recordMode = false } = {}) {
  createRoot(el).render(
    <StrictMode>
      <MetricsApp recordMode={recordMode} />
    </StrictMode>
  )
}
