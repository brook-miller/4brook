import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Local copy editor (pencil button), dev server only. See public/edit.js.
if (import.meta.env.DEV) {
  const s = document.createElement('script')
  s.src = '/edit.js'
  document.body.appendChild(s)
}
