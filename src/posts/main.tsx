import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import { Archive } from './Archive'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Archive />
  </StrictMode>,
)

if (import.meta.env.DEV) {
  const s = document.createElement('script')
  s.src = '/edit.js'
  document.body.appendChild(s)
}
