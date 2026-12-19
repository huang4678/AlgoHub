import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { router } from '@/router'
import '@/styles/tokens.css'
import '@/styles/base.css'
import '@/styles/layout.css'
import '@/styles/rating-tones.css'

import { installGuards } from '@/router/guards'
const pinia = createPinia()
installGuards(router, pinia)
createApp(App).use(pinia).use(router).mount('#app')
