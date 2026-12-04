<script setup>
import { ref } from 'vue'
import { readCookieConsent } from '../cookieConsent.js'
import { useAuthStore } from '../stores/auth'

const auth = useAuthStore()
const choice = ref(readCookieConsent())
const pending = ref(false)

async function choose(allow) {
  if (pending.value || choice.value) return
  pending.value = true
  try {
    await auth.applyCookieConsent(allow)
    choice.value = allow ? 'allow' : 'deny'
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <div v-if="!choice" class="cookie-consent" role="dialog" aria-label="要不要记住登录状态">
    <div class="cookie-card">
      <div class="cookie-copy">
        <h2>下次打开，还用这次的登录吗？</h2>
        <p>记住的话，之后进来不用再填账号密码。先不用的话，关掉浏览器后会退出登录。</p>
      </div>
      <div class="cookie-actions">
        <button type="button" class="ghost" :disabled="pending" @click="choose(false)">先不用</button>
        <button type="button" class="primary" :disabled="pending" @click="choose(true)">记住我</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.cookie-consent {
  position: fixed;
  z-index: 1200;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  justify-content: center;
  padding:
    12px
    max(16px, env(safe-area-inset-right, 0px))
    max(16px, env(safe-area-inset-bottom, 0px))
    max(16px, env(safe-area-inset-left, 0px));
  pointer-events: none;
}

.cookie-card {
  pointer-events: auto;
  width: min(720px, 100%);
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 16px 16px 16px 18px;
  border: 1px solid rgba(226, 191, 114, 0.45);
  border-radius: 16px;
  background: rgba(12, 16, 14, 0.94);
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.45);
  backdrop-filter: blur(16px);
}

.cookie-copy {
  min-width: 0;
  flex: 1;
}

h2 {
  margin: 0;
  font-size: 16px;
  line-height: 1.35;
}

p {
  margin: 6px 0 0;
  color: var(--text-dim);
  font-size: 13px;
  line-height: 1.5;
}

.cookie-actions {
  display: flex;
  flex: none;
  gap: 8px;
}

@media (max-width: 680px) {
  .cookie-card {
    flex-direction: column;
    align-items: stretch;
    gap: 12px;
  }

  .cookie-actions {
    justify-content: flex-end;
  }
}
</style>
