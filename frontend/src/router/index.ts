import { createRouter, createWebHistory } from 'vue-router'

import Overview from '@/views/Overview.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'
import PatrolDashboard from '@/views/PatrolDashboard.vue'
import OfflineSyncView from '@/views/OfflineSyncView.vue'
import ProxyPatrolView from '@/views/ProxyPatrolView.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'overview', component: Overview },
    { path: '/dashboard', name: 'dashboard', component: PatrolDashboard },
    { path: '/sync', name: 'sync', component: OfflineSyncView },
    // 代巡凭据与离线核销专用办理入口；静态路由优先于 /:moduleKey
    {
      path: '/proxy',
      name: 'proxy-patrol',
      component: ProxyPatrolView,
      alias: ['/daixun', '/proxy-patrol', '/daixun-hexiao'],
    },
    { path: '/:moduleKey', name: 'module', component: WorkbenchView, props: true },
  ],
})

export default router