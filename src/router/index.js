import { createRouter, createWebHistory } from 'vue-router'
import LobbyView from '../views/LobbyView.vue'
import { useAuthStore } from '../stores/auth'

const labRoutes = [
  {
    path: '/pose-lab',
    name: 'pose-lab',
    component: () => import('../views/CardPoseLabView.vue'),
  },
  {
    path: '/seat-lab',
    name: 'seat-lab',
    component: () => import('../views/SeatLayoutLabView.vue'),
  },
  {
    path: '/char-pose-lab',
    name: 'char-pose-lab',
    component: () => import('../views/CharacterPoseLabView.vue'),
  },
  {
    path: '/table-lab',
    name: 'table-lab',
    component: () => import('../views/TableLabView.vue'),
  },
  {
    path: '/seat-slot-lab',
    name: 'seat-slot-lab',
    component: () => import('../views/SeatSlotLabView.vue'),
  },
]

const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      name: 'lobby',
      component: LobbyView,
    },
    {
      path: '/table/:code(\\d{6})',
      name: 'table',
      component: () => import('../views/TableView.vue'),
    },
    {
      path: '/admin',
      name: 'admin',
      component: () => import('../views/AdminView.vue'),
      meta: { requiresAdmin: true },
    },
    ...(import.meta.env.DEV ? labRoutes : []),
    {
      path: '/:pathMatch(.*)*',
      redirect: '/',
    },
  ],
})

router.beforeEach(async (to) => {
  if (!to.meta?.requiresAdmin) return true
  const auth = useAuthStore()
  if (!auth.ready) await auth.refreshMe()
  if (!auth.isAdmin) return { name: 'lobby' }
  return true
})

export default router
