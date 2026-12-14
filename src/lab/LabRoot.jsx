import React, { Component } from 'react'
import { createRoot } from 'react-dom/client'
import { Leva } from 'leva'
import './styles.css'
import { App } from './App'
import { RecordingProvider } from './recording/RecordingContext.jsx'

class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    console.error('App crashed', error, info)
  }

  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 32, fontFamily: 'monospace', color: '#900' }}>
          <h2>Render error</h2>
          <pre style={{ whiteSpace: 'pre-wrap' }}>{String(this.state.error?.stack || this.state.error)}</pre>
        </div>
      )
    }
    return this.props.children
  }
}

function isRecordStudioPath() {
  return window.location.pathname.replace(/\/$/, '') === '/lab/record'
}

function Root() {
  const studio = isRecordStudioPath()

  return (
    <ErrorBoundary>
      <RecordingProvider studio={studio}>
        <App />
        <Leva collapsed={false} titleBar={{ title: studio ? 'Record studio' : 'Controls' }} />
      </RecordingProvider>
    </ErrorBoundary>
  )
}

export function mountLab(el) {
  createRoot(el).render(<Root />)
}
