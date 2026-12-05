import { createRouter, createWebHistory } from 'vue-router'
import LobbyView from '../views/LobbyView.vue'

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
  {
    path: '/hand-lab',
    name: 'hand-lab',
    component: () => import('../views/HandLabView.vue'),
  },
  {
    path: '/showdown-lab',
    name: 'showdown-lab',
    component: () => import('../views/ShowdownLabView.vue'),
  },
  {
    path: '/nameplate-lab',
    name: 'nameplate-lab',
    component: () => import('../views/NameplateLabView.vue'),
  },
  {
    path: '/hud-hole-lab',
    name: 'hud-hole-lab',
    component: () => import('../views/HudHoleLabView.vue'),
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
    },
    ...(import.meta.env.DEV ? labRoutes : []),
    {
      path: '/:pathMatch(.*)*',
      redirect: '/',
    },
  ],
})

export default router
