import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'

if (self === top) {
  // Keep the entry URL on reload, even while an old worker controls the app root.
  if (location.pathname === import.meta.env.BASE_URL + 'connect.html' && !location.hash) {
    history.replaceState(null, '', '#/settings')
  }
  createRoot(document.getElementById('root')!).render(<App/>)
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      void navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js', { updateViaCache: 'none' })
        .catch(() => { /* Online use continues if the browser disallows service workers. */ })
    })
  }
}
