import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'

if (self === top) {
  if (location.pathname === import.meta.env.BASE_URL + 'connect.html') {
    history.replaceState(null, '', import.meta.env.BASE_URL + (location.hash || '#/settings'))
  }
  createRoot(document.getElementById('root')!).render(<App/>)
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      void navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js', { updateViaCache: 'none' })
        .catch(() => { /* Online use continues if the browser disallows service workers. */ })
    })
  }
}
