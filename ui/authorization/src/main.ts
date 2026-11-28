import { createApp } from 'vue'

import { registerPlugins } from '@/plugins'

import App from './App.vue'
import { loadRuntimeConfig } from './runtime-config'

loadRuntimeConfig()
  .then(() => {
    const app = createApp(App)
    registerPlugins(app)
    app.mount('#app')
  })
  .catch((error: unknown) => {
    console.error('Failed to initialize app:', error)

    document.getElementById('app')!.innerHTML = `
      <div style="padding: 20px; text-align: center;">
        <h1>Configuration Error</h1>
        <p>Failed to load configuration. Please refresh the page.</p>
      </div>
    `
  })
