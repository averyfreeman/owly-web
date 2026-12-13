import { MotionPlugin } from '@vueuse/motion'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import AppSidebar from '@/components/AppSidebar.vue'
import CodexUsagePanel from '@/components/providers/CodexUsagePanel.vue'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAuthStore } from '@/stores/auth'
import {
  LEFT_SIDEBAR_DEFAULT_WIDTH,
  LEFT_SIDEBAR_MAX_WIDTH,
  LEFT_SIDEBAR_MIN_WIDTH,
  useUIStateStore,
} from '@/stores/uiState'

async function flushUi() {
  await Promise.resolve()
  await nextTick()
  await new Promise(resolve => setTimeout(resolve, 0))
  await nextTick()
}

describe('desktop & web UI polish', () => {
  let host: HTMLDivElement

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    host.remove()
    document.body.innerHTML = ''
  })

  it('uiState clamps leftSidebarWidth between 180 and 360 with 220 default', () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const uiStore = useUIStateStore()

    expect(uiStore.state.leftSidebarWidth).toBe(LEFT_SIDEBAR_DEFAULT_WIDTH)
    uiStore.setLeftSidebarWidth(90)
    expect(uiStore.state.leftSidebarWidth).toBe(LEFT_SIDEBAR_MIN_WIDTH)
    uiStore.setLeftSidebarWidth(500)
    expect(uiStore.state.leftSidebarWidth).toBe(LEFT_SIDEBAR_MAX_WIDTH)
    uiStore.setLeftSidebarWidth(264.4)
    expect(uiStore.state.leftSidebarWidth).toBe(264)
  })

  it('AppSidebar renders enlarged #BCE7EC rounded-10% brand icon and keyboard-resizes width', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const uiStore = useUIStateStore()
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: { template: '<div />' } },
        { path: '/configuration', component: { template: '<div />' } },
      ],
    })
    await router.push('/')
    await router.isReady()

    const app = createApp({
      render: () => h(TooltipProvider, null, {
        default: () => h(AppSidebar, { mobileOpen: false }),
      }),
    })
    app.use(pinia)
    app.use(router)
    app.use(MotionPlugin)
    app.mount(host)
    await flushUi()

    const brandTile = host.querySelector<HTMLElement>('[data-testid="owly-brand-icon"]')!
    expect(brandTile).not.toBeNull()
    expect(brandTile.className).toContain('size-[37px]')
    expect(brandTile.className).toContain('rounded-[10%]')
    expect(brandTile.className).toContain('bg-[#BCE7EC]')

    const handle = host.querySelector<HTMLElement>('[data-testid="sidebar-resize-handle"]')!
    expect(handle.getAttribute('role')).toBe('separator')
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await flushUi()
    expect(uiStore.state.leftSidebarWidth).toBe(LEFT_SIDEBAR_DEFAULT_WIDTH + 16)

    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }))
    await flushUi()
    expect(uiStore.state.leftSidebarWidth).toBe(LEFT_SIDEBAR_DEFAULT_WIDTH)

    app.unmount()
  })

  it('CodexUsagePanel collapses/expands cleanly while preserving summary badges', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const auth = useAuthStore()
    auth.fetchWithAuth = vi.fn(async () => ({
      connected: true,
      app_server_installed: true,
      usage: {
        plan_type: 'pro',
        ordinary_usage_allowed: true,
        primary: { used_percent: 20, remaining_percent: 80, window_duration_mins: 300, resets_at: null },
        secondary: null,
        has_credits: false,
        unlimited_credits: false,
        credits_balance: null,
        reset_credits: { available_count: 2, credits: [] },
        token_usage: null,
      },
      reset_policy: {
        allow_agent_auto_apply_reset: false,
        auto_apply_remaining_threshold_percent: 5,
      },
      auto_apply_eligible: false,
      warning: null,
    })) as typeof auth.fetchWithAuth

    const app = createApp(CodexUsagePanel)
    app.use(pinia)
    app.mount(host)
    await flushUi()

    const toggle = host.querySelector<HTMLButtonElement>('[data-testid="codex-usage-toggle"]')!
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(host.querySelector('[data-testid="codex-usage-body"]')).not.toBeNull()

    // Collapse panel -> body hides while summary pills remain visible
    toggle.click()
    await flushUi()
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(host.querySelector('[data-testid="codex-usage-body"]')).toBeNull()
    expect(host.querySelector('[data-testid="codex-plan-badge"]')?.textContent?.trim()).toBe('pro')
    expect(host.querySelector('[data-testid="codex-resets-badge"]')?.textContent?.trim()).toContain('2 resets remaining')

    // Re-expand
    toggle.click()
    await flushUi()
    expect(host.querySelector('[data-testid="codex-usage-body"]')).not.toBeNull()

    app.unmount()
  })
})
