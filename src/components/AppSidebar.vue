<script setup lang="ts">
import { ToolCaseIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/vue'
import { Icon } from '@iconify/vue'
import { useMediaQuery } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useAuthStore } from '@/stores/auth'
import {
  LEFT_SIDEBAR_DEFAULT_WIDTH,
  LEFT_SIDEBAR_MAX_WIDTH,
  LEFT_SIDEBAR_MIN_WIDTH,
  useUIStateStore,
} from '@/stores/uiState'

const props = defineProps<{ mobileOpen: boolean }>()
const emit = defineEmits<{ close: [] }>()

const COLLAPSE_SNAP_WIDTH = 120
const COLLAPSED_RAIL_WIDTH = 64

const route = useRoute()
const uiStore = useUIStateStore()
const auth = useAuthStore()
const { state } = storeToRefs(uiStore)
const mobileCloseButton = ref<HTMLButtonElement | null>(null)
const isMobile = useMediaQuery('(max-width: 639px)')
const isResizing = ref(false)

type LeafNavItem = { icon?: string, hugeIcon?: object, label: string, to: string }
type GroupNavItem = { icon: string, label: string, children: LeafNavItem[] }

const isCollapsed = computed(() => !isMobile.value && state.value.leftSidebarCollapsed)

const desktopSidebarStyle = computed(() => {
  if (isMobile.value)
    return undefined
  const width = isCollapsed.value ? COLLAPSED_RAIL_WIDTH : state.value.leftSidebarWidth
  return { width: `${width}px` }
})

const navItems: Array<LeafNavItem | GroupNavItem> = [
  { icon: 'hugeicons:dashboard-square-01', label: 'Dashboard', to: '/' },
  { icon: 'hugeicons:chat-01', label: 'Chat', to: '/cowork' },
  { icon: 'hugeicons:clock-01', label: 'History', to: '/history' },
  { icon: 'hugeicons:workflow-square-01', label: 'Planner', to: '/planner' },
  { hugeIcon: ToolCaseIcon, label: 'Tools', to: '/tools' },
  { icon: 'hugeicons:task-01', label: 'Scheduled', to: '/scheduled' },
  { icon: 'hugeicons:analytics-01', label: 'Cost Tracking', to: '/cost-tracking' },
  {
    icon: 'hugeicons:activity-02',
    label: 'Diagnostics',
    children: [
      { icon: 'hugeicons:pulse-01', label: 'Logs', to: '/logs' },
      { icon: 'hugeicons:first-aid-kit', label: 'Doctor', to: '/doctor' },
    ],
  },
]

const settingsItems = computed<LeafNavItem[]>(() => [
  ...(auth.sharedSession
    ? []
    : [
        { icon: 'hugeicons:plug-01', label: 'Connections', to: '/settings/connections' },
      ]),
  { icon: 'hugeicons:ai-network', label: 'Providers', to: '/settings/providers' },
  ...(auth.sharedSession
    ? []
    : [
        { icon: 'hugeicons:robot-01', label: 'Agent', to: '/settings/agent' },
        { icon: 'hugeicons:database', label: 'Memory', to: '/settings/memory' },
        { icon: 'hugeicons:globe-02', label: 'Gateway', to: '/settings/gateway' },
        { icon: 'hugeicons:sliders-horizontal', label: 'Configuration', to: '/configuration' },
      ]),
  { icon: 'hugeicons:paint-brush-01', label: 'Preferences', to: '/settings' },
])

const visibleNavItems = computed<Array<LeafNavItem | GroupNavItem>>(() => [
  ...(auth.sharedSession
    ? navItems.filter(item => 'to' in item && (item.to === '/cowork' || item.to === '/history' || item.to === '/planner'))
    : navItems),
  { icon: 'hugeicons:settings-02', label: 'Settings', children: settingsItems.value },
])

const openGroups = ref<Record<string, boolean>>({ Diagnostics: true })
watch(() => route.path, (path) => {
  if (path === '/settings' || path.startsWith('/settings/') || path === '/configuration')
    openGroups.value.Settings = true
}, { immediate: true })

const toggleGroup = (group: string) => {
  if (isCollapsed.value) {
    uiStore.setLeftSidebarCollapsed(false)
    openGroups.value[group] = true
    return
  }
  openGroups.value[group] = !openGroups.value[group]
}

const isGroupOpen = (group: string) => openGroups.value[group] ?? false

const isRouteActive = (path: string) => route.path === path

const isGroupActive = (children: LeafNavItem[]) => children.some(child => isRouteActive(child.to))

const isGroupNavItem = (item: LeafNavItem | GroupNavItem): item is GroupNavItem => 'children' in item

const getNavItemKey = (item: LeafNavItem | GroupNavItem) => (isGroupNavItem(item) ? `group-${item.label}` : item.to)

function startResize(event: PointerEvent) {
  if (isMobile.value || event.button !== 0)
    return
  event.preventDefault()
  const target = event.currentTarget as HTMLElement | null
  if (target && typeof target.setPointerCapture === 'function')
    target.setPointerCapture(event.pointerId)

  isResizing.value = true
  document.body.classList.add('select-none')

  const onMove = (moveEvent: PointerEvent) => {
    const nextX = moveEvent.clientX
    if (nextX < COLLAPSE_SNAP_WIDTH) {
      uiStore.setLeftSidebarCollapsed(true)
      return
    }
    if (state.value.leftSidebarCollapsed)
      uiStore.setLeftSidebarCollapsed(false)
    uiStore.setLeftSidebarWidth(nextX)
  }

  const onUp = () => {
    isResizing.value = false
    document.body.classList.remove('select-none')
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onUp)
  }

  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onUp)
}

function resetSidebarWidth() {
  uiStore.setLeftSidebarCollapsed(false)
  uiStore.setLeftSidebarWidth(LEFT_SIDEBAR_DEFAULT_WIDTH)
}

function onResizeHandleKeydown(event: KeyboardEvent) {
  if (event.key === 'ArrowLeft') {
    event.preventDefault()
    if (!state.value.leftSidebarCollapsed && state.value.leftSidebarWidth <= LEFT_SIDEBAR_MIN_WIDTH) {
      uiStore.setLeftSidebarCollapsed(true)
    }
    else if (!state.value.leftSidebarCollapsed) {
      uiStore.setLeftSidebarWidth(state.value.leftSidebarWidth - 16)
    }
  }
  else if (event.key === 'ArrowRight') {
    event.preventDefault()
    if (state.value.leftSidebarCollapsed) {
      uiStore.setLeftSidebarCollapsed(false)
      uiStore.setLeftSidebarWidth(LEFT_SIDEBAR_MIN_WIDTH)
    }
    else {
      uiStore.setLeftSidebarWidth(state.value.leftSidebarWidth + 16)
    }
  }
  else if (event.key === 'Home') {
    event.preventDefault()
    resetSidebarWidth()
  }
}

onBeforeUnmount(() => {
  document.body.classList.remove('select-none')
})

async function focusMobileCloseButton() {
  await nextTick()
  mobileCloseButton.value?.focus()
}

defineExpose({ focusMobileCloseButton })
</script>

<template>
  <aside
    id="app-navigation"
    v-motion
    :initial="{ opacity: 0, x: -20 }"
    :enter="{ opacity: 1, x: 0, transition: { duration: 300 } }"
    :style="desktopSidebarStyle"
    class="relative h-full shrink-0 flex flex-col border-r border-border/50 bg-card select-none max-sm:fixed max-sm:inset-y-0 max-sm:left-0 max-sm:z-50 max-sm:w-[min(85vw,280px)] sm:relative sm:translate-x-0 motion-reduce:transition-none"
    :class="[
      isResizing ? 'transition-none' : 'transition-[transform,width] duration-200 ease-out',
      props.mobileOpen ? 'translate-x-0' : '-translate-x-full sm:translate-x-0',
    ]"
    :aria-hidden="isMobile && !props.mobileOpen ? 'true' : undefined"
    :inert="isMobile && !props.mobileOpen"
    :role="isMobile && props.mobileOpen ? 'dialog' : undefined"
    :aria-modal="isMobile && props.mobileOpen ? 'true' : undefined"
    aria-label="Primary navigation"
    data-testid="app-sidebar"
    :data-collapsed="isCollapsed ? 'true' : 'false'"
  >
    <div class="h-14 shrink-0 flex items-center justify-between px-3.5" :class="isCollapsed ? 'justify-center px-2' : ''">
      <RouterLink
        to="/"
        class="inline-flex items-center gap-2.5 rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        aria-label="Owly home"
      >
        <span
          class="inline-flex size-[37px] shrink-0 items-center justify-center overflow-hidden rounded-[10%] bg-[#BCE7EC] p-0.5 shadow-xs ring-1 ring-black/10 dark:ring-white/15"
          data-testid="owly-brand-icon"
        >
          <img
            src="/owly-icon.png"
            alt=""
            aria-hidden="true"
            class="size-full object-contain"
          >
        </span>
        <span v-if="!isCollapsed" class="truncate text-[26px] leading-none font-semibold tracking-wide text-emerald-600 sidebar-brand">OWLY</span>
      </RouterLink>
      <button
        ref="mobileCloseButton"
        type="button"
        class="inline-flex size-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted/50 hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:hidden"
        aria-label="Close navigation menu"
        @click="emit('close')"
      >
        <Icon icon="hugeicons:cancel-01" class="size-5" aria-hidden="true" />
      </button>
    </div>

    <nav class="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-4" aria-label="Main menu">
      <template v-for="(item, i) in visibleNavItems" :key="getNavItemKey(item)">
        <div
          v-if="isGroupNavItem(item)"
          v-motion
          :initial="{ opacity: 0, x: -10 }"
          :enter="{ opacity: 1, x: 0, transition: { delay: 50 + i * 30 } }"
          class="flex flex-col"
        >
          <Tooltip :disabled="!isCollapsed">
            <TooltipTrigger as-child>
              <button
                type="button"
                class="flex items-center gap-3 px-3 py-2 text-[13px] font-medium rounded-md transition-colors duration-150 w-full"
                :class="[
                  isGroupActive(item.children)
                    ? 'text-foreground bg-muted/20'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/25',
                  isCollapsed ? 'justify-center !px-2' : '',
                ]"
                :aria-label="item.label"
                :aria-expanded="!isCollapsed && isGroupOpen(item.label)"
                @click="toggleGroup(item.label)"
              >
                <Icon :icon="item.icon" class="size-[19px] shrink-0" aria-hidden="true" />
                <span v-if="!isCollapsed" class="truncate">{{ item.label }}</span>
                <Icon
                  v-if="!isCollapsed"
                  icon="hugeicons:arrow-down-01"
                  class="size-3 ml-auto shrink-0 transition-transform duration-200"
                  :class="isGroupOpen(item.label) ? 'rotate-0' : '-rotate-90'"
                  aria-hidden="true"
                />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" :side-offset="8">
              {{ item.label }}
            </TooltipContent>
          </Tooltip>

          <div
            v-if="!isCollapsed && isGroupOpen(item.label)"
            v-motion
            :initial="{ opacity: 0, scaleY: 0.85 }"
            :enter="{ opacity: 1, scaleY: 1, transition: { duration: 260, easing: 'easeOut' } }"
            :leave="{ opacity: 0, scaleY: 0.85, transition: { duration: 200, easing: 'easeIn' } }"
            class="mt-0.5 flex flex-col gap-0.5 overflow-hidden origin-top"
          >
            <RouterLink
              v-for="child in item.children"
              :key="child.to"
              :to="child.to"
              class="flex items-center gap-2.5 pl-9 pr-3 py-1.5 text-[12px] font-medium rounded-md transition-colors duration-150"
              :class="[
                isRouteActive(child.to)
                  ? 'text-foreground bg-muted/25'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted/25',
              ]"
              @click="isMobile && emit('close')"
            >
              <Icon :icon="child.icon ?? 'hugeicons:circle'" class="size-4 shrink-0" aria-hidden="true" />
              <span class="truncate">{{ child.label }}</span>
            </RouterLink>
          </div>
        </div>

        <Tooltip v-else :disabled="!isCollapsed">
          <TooltipTrigger as-child>
            <RouterLink
              v-motion
              :initial="{ opacity: 0, x: -10 }"
              :enter="{ opacity: 1, x: 0, transition: { delay: 50 + i * 30 } }"
              :to="item.to"
              class="flex items-center gap-3 px-3 py-2 text-[13px] font-medium rounded-md transition-colors duration-150"
              :class="[
                isRouteActive(item.to)
                  ? 'text-foreground bg-muted/25'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted/25',
                isCollapsed ? 'justify-center !px-2' : '',
              ]"
              :aria-label="isCollapsed ? item.label : undefined"
              @click="isMobile && emit('close')"
            >
              <HugeiconsIcon
                v-if="item.hugeIcon"
                :icon="item.hugeIcon"
                :size="19"
                color="currentColor"
                :stroke-width="1.5"
                class="shrink-0"
                aria-hidden="true"
              />
              <Icon v-else :icon="item.icon ?? 'hugeicons:circle'" class="size-[19px] shrink-0" aria-hidden="true" />
              <span v-if="!isCollapsed" class="truncate">{{ item.label }}</span>
            </RouterLink>
          </TooltipTrigger>
          <TooltipContent side="right" :side-offset="8">
            {{ item.label }}
          </TooltipContent>
        </Tooltip>
      </template>
    </nav>

    <!-- Desktop drag-to-resize handle -->
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize navigation sidebar"
      :aria-valuemin="LEFT_SIDEBAR_MIN_WIDTH"
      :aria-valuemax="LEFT_SIDEBAR_MAX_WIDTH"
      :aria-valuenow="isCollapsed ? COLLAPSED_RAIL_WIDTH : state.leftSidebarWidth"
      tabindex="0"
      title="Drag to resize sidebar (double-click to reset)"
      class="hidden sm:block absolute inset-y-0 -right-1 z-30 w-2 cursor-col-resize group focus-visible:outline-none"
      data-testid="sidebar-resize-handle"
      @pointerdown="startResize"
      @dblclick="resetSidebarWidth"
      @keydown="onResizeHandleKeydown"
    >
      <span
        class="mx-auto block h-full w-0.5 transition-colors group-hover:bg-primary/50 group-focus-visible:bg-primary"
        :class="isResizing ? 'bg-primary' : 'bg-transparent'"
      />
    </div>
  </aside>
</template>

<style scoped>
.sidebar-brand {
  font-family: 'Plumby', 'Inter', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
}
</style>
