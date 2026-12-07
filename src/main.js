import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './router'
import { useAuthStore } from './stores/auth'
import './style.css'

const app = createApp(App)
const pinia = createPinia()

app.use(pinia)
app.use(router)

// Keep Three.js and card canvas code out of the dedicated mobile client bundle path.
const mobileRouteReady = router.isReady().then(() => {
  if (router.currentRoute.value.name === 'mobile-home' || router.currentRoute.value.name === 'mobile-table') return null
  return import('./three/cards.js').then(({ warmCardFonts }) => warmCardFonts())
})
Promise.all([useAuthStore(pinia).refreshMe(), mobileRouteReady]).finally(() => {
  app.mount('#app')
})

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/service-worker.js').catch(() => {}), { once: true })
}
