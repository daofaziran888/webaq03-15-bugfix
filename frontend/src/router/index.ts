import { createRouter, createWebHistory } from 'vue-router'

import Overview from '@/views/Overview.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'overview', component: Overview },
    {
      // 从检测项目行「转入分析」的稳定深链：按项目 id 锁定办理身份
      path: '/analysis/handle/:projectId',
      redirect: (to) => ({
        path: '/analysis',
        query: { projectId: String(to.params.projectId) },
      }),
    },
    { path: '/:moduleKey', name: 'module', component: WorkbenchView, props: true },
  ],
})

export default router
