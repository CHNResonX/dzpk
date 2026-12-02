import { ref, watch } from 'vue'
import { PrefKey, getFlag, setFlag } from '../prefs.js'

/** Collapsible panel open-state, persisted in localStorage. Default: open. */
export function usePanelOpen(key, defaultOpen = true) {
  const storageKey = PrefKey.panel(key)
  const open = ref(getFlag(storageKey, defaultOpen))
  watch(open, (value) => setFlag(storageKey, value))
  function toggle() {
    open.value = !open.value
  }
  return { open, toggle }
}
