import { createRouter, createWebHistory } from 'vue-router'

import { getWebId } from '@/effect'
import { useCoreStore } from '@/store/core'

const routes = [
  {
    path: '/',
    component: () => import('@/layouts/default/Default.vue'),
    children: [
      {
        path: '',
        name: 'dashboard',
        component: () => import('@/views/Dashboard.vue'),
        children: [
          {
            path: '/applications',
            name: 'application-list',
            component: () => import('@/views/ApplicationList.vue'),
          },
          {
            path: '/social-agents',
            name: 'social-agent-list',
            component: () => import('@/views/SocialAgentList.vue'),
          },
          {
            path: '/roles',
            name: 'role-list',
            component: () => import('@/views/RoleList.vue'),
          },
          {
            path: '/role',
            name: 'role',
            component: () => import('@/views/Role.vue'),
          },
          {
            path: '/data-registries',
            name: 'data-registry-list',
            component: () => import('@/views/DataRegistryList.vue'),
          },
          {
            path: '/authorizations',
            name: 'authorizations',
            component: () => import('@/views/Authorizations.vue'),
          },
          {
            path: '/settings',
            name: 'settings',
            component: () => import('@/views/Settings.vue'),
          },
          {
            path: '/invitation',
            name: 'invitation',
            component: () => import('@/views/Invitation.vue'),
          },
        ],
      },
      {
        path: '/authorize',
        name: 'authorization',
        component: () => import('@/views/Authorization.vue'),
      },
      {
        path: '/login',
        name: 'login',
        component: () => import('@/views/Authentication.vue'),
      },
    ],
  },
]

const router = createRouter({
  history: createWebHistory(process.env.BASE_URL),
  routes,
})

router.beforeEach(async (to) => {
  if (to.name === 'login') {
    return undefined
  }

  const coreStore = useCoreStore()

  if (coreStore.userId) {
    return
  }
  try {
    const webId = await getWebId()
    if (webId) {
      coreStore.userId = webId
    } else {
      return { name: 'login' }
    }
  } catch {
    return { name: 'login' }
  }
})

export default router
