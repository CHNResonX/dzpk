import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './router'
import { useAuthStore } from './stores/auth'
import { warmCardFonts } from './three/cards.js'
import './style.css'

const app = createApp(App)
const pinia = createPinia()

app.use(pinia)
app.use(router)

// Board / HUD ranks paint to canvas — wait for the condensed face so figures match.
Promise.all([useAuthStore(pinia).refreshMe(), warmCardFonts()]).finally(() => {
  app.mount('#app')
})
