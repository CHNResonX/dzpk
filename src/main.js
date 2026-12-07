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

// Keep the lightweight mobile lobby free of Three.js; mobile game rooms use the 3D table.
const mobileRouteReady = router.isReady().then(() => {
  if (router.currentRoute.value.name === 'mobile-home') return null
  return import('./three/cards.js').then(({ warmCardFonts }) => warmCardFonts())
})
Promise.all([useAuthStore(pinia).refreshMe(), mobileRouteReady]).finally(() => {
  app.mount('#app')
})

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/service-worker.js').catch(() => {}), { once: true })
}
