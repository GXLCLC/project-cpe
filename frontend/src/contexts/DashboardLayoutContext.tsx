/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { api } from '../api'

export type DashboardStaticCardId =
  | 'status'
  | 'quick'
  | 'connection'
  | 'sms'
  | 'resources'
  | 'speed'
  | 'traffic'
  | 'publicIp'

export type DashboardCustomCardId = `custom-${string}`
export type DashboardCardId = DashboardStaticCardId | DashboardCustomCardId
export type DashboardCustomWidgetType = 'text' | 'image'

export interface DashboardLayoutItem {
  id: DashboardCardId
  x: number
  y: number
  w: number
  h: number
  minW: number
  minH: number
}

export interface DashboardCustomWidget {
  id: DashboardCustomCardId
  type: DashboardCustomWidgetType
  title: string
  content: string
}

interface DashboardLayoutSnapshot {
  layout: DashboardLayoutItem[]
  widgets: DashboardCustomWidget[]
}

interface DashboardLayoutContextType {
  editMode: boolean
  setEditMode: (enabled: boolean) => void
  isDirty: boolean
  layout: DashboardLayoutItem[]
  setLayout: (layout: DashboardLayoutItem[]) => void
  widgets: DashboardCustomWidget[]
  addCustomWidget: (type: DashboardCustomWidgetType) => void
  updateCustomWidget: (id: DashboardCustomCardId, patch: Partial<Omit<DashboardCustomWidget, 'id'>>) => void
  removeCustomWidget: (id: DashboardCustomCardId) => void
  editingWidgetId: DashboardCustomCardId | null
  setEditingWidgetId: (id: DashboardCustomCardId | null) => void
  saveLayout: () => void
  resetLayout: () => void
}

const DASHBOARD_LAYOUT_STORAGE_KEY = 'udx710-dashboard-layout-v14'
const LEGACY_DASHBOARD_LAYOUT_STORAGE_KEYS = [
  'udx710-dashboard-layout-v13',
  'udx710-dashboard-layout-v12',
  'udx710-dashboard-layout-v11',
  'udx710-dashboard-layout-v10',
  'udx710-dashboard-layout-v9',
  'udx710-dashboard-layout-v8',
  'udx710-dashboard-layout-v7',
  'udx710-dashboard-layout-v6',
  'udx710-dashboard-layout-v5',
  'udx710-dashboard-layout-v4',
  'udx710-dashboard-layout-v3',
  'udx710-dashboard-layout-v2',
  'udx710-dashboard-layout-v1',
]
export const DASHBOARD_GRID_COLUMNS = 12
export const DASHBOARD_GRID_MAX_ROWS = 20
const TEXT_WIDGET_CONTENT_LIMIT = 120000
const IMAGE_WIDGET_CONTENT_LIMIT = 8000000
const SYSTEM_RESOURCES_DEFAULT_SIZE = { w: 3, h: 4 }
const TRAFFIC_DEFAULT_SIZE = { w: 3, h: 4 }
const CUSTOM_WIDGET_DEFAULT_SIZE = { w: 2, h: 2 }
const CUSTOM_WIDGET_MIN_SIZE = { w: 1, h: 1 }

// Bento 满铺布局（12 列，3.6.3：公网出口加宽 1 列，移动网络右移缩 1 列）
// 顶部：公网出口 3×2 (0,0)｜移动网络 3×2 (3,0)｜连接质量 3×2 (6,0)｜系统资源 3×4 (9,0)
// 第二行：快捷控制 2×2 (0,2)｜短信快捷 7×2 (2,2)
// 底部：实时网速 9×5 (0,4)｜流量统计 3×4 (9,4)
export const DEFAULT_DASHBOARD_LAYOUT: DashboardLayoutItem[] = [
  { id: 'publicIp', x: 0, y: 0, w: 3, h: 2, minW: 2, minH: 2 },
  { id: 'status', x: 3, y: 0, w: 3, h: 2, minW: 3, minH: 2 },
  { id: 'connection', x: 6, y: 0, w: 3, h: 2, minW: 3, minH: 2 },
  {
    id: 'resources',
    x: 9,
    y: 0,
    w: SYSTEM_RESOURCES_DEFAULT_SIZE.w,
    h: SYSTEM_RESOURCES_DEFAULT_SIZE.h,
    minW: SYSTEM_RESOURCES_DEFAULT_SIZE.w,
    minH: 4,
  },
  { id: 'quick', x: 0, y: 2, w: 2, h: 2, minW: 2, minH: 2 },
  { id: 'sms', x: 2, y: 2, w: 7, h: 2, minW: 6, minH: 2 },
  { id: 'speed', x: 0, y: 4, w: 9, h: 5, minW: 4, minH: 5 },
  {
    id: 'traffic',
    x: 9,
    y: 4,
    w: TRAFFIC_DEFAULT_SIZE.w,
    h: TRAFFIC_DEFAULT_SIZE.h,
    minW: TRAFFIC_DEFAULT_SIZE.w,
    minH: 4,
  },
]

// 历史默认布局坐标，用于自动迁移到当前默认布局
// 默认模板整体替换为当前默认坐标；preserveNewCards=true 的模板只调整旧卡片坐标，
// 新卡片（如流量统计）沿用当前默认位置补齐。
interface LegacyDefaultLayout {
  positions: Record<string, { x: number; y: number; w: number; h: number }>
  preserveNewCards?: boolean
}

const LEGACY_DEFAULT_LAYOUTS: LegacyDefaultLayout[] = [
  {
    positions: {
      status: { x: 0, y: 0, w: 12, h: 1 },
      quick: { x: 0, y: 1, w: 3, h: 3 },
      connection: { x: 3, y: 1, w: 3, h: 3 },
      sim: { x: 6, y: 1, w: 3, h: 3 },
      resources: { x: 9, y: 1, w: 3, h: 6 },
      speed: { x: 0, y: 4, w: 8, h: 5 },
      temperature: { x: 8, y: 7, w: 4, h: 3 },
    },
  },

  {
    positions: {
      status: { x: 0, y: 0, w: 12, h: 1 },
      quick: { x: 0, y: 1, w: 3, h: 3 },
      connection: { x: 3, y: 1, w: 3, h: 3 },
      sim: { x: 6, y: 1, w: 3, h: 3 },
      resources: { x: 9, y: 1, w: 3, h: 6 },
      temperature: { x: 0, y: 4, w: 9, h: 3 },
      speed: { x: 0, y: 7, w: 12, h: 5 },
    },
  },

  {
    positions: {
      status: { x: 0, y: 0, w: 12, h: 1 },
      connection: { x: 0, y: 1, w: 3, h: 3 },
      sim: { x: 3, y: 1, w: 3, h: 3 },
      quick: { x: 6, y: 1, w: 3, h: 3 },
      resources: { x: 9, y: 1, w: 3, h: 7 },
      speed: { x: 0, y: 4, w: 9, h: 4 },
      temperature: { x: 0, y: 8, w: 12, h: 2 },
    },
  },

  {
    positions: {
      status: { x: 0, y: 0, w: 12, h: 1 },
      connection: { x: 0, y: 1, w: 3, h: 3 },
      sim: { x: 3, y: 1, w: 3, h: 3 },
      quick: { x: 6, y: 1, w: 3, h: 3 },
      resources: { x: 9, y: 1, w: 3, h: 8 },
      speed: { x: 0, y: 4, w: 9, h: 5 },
      temperature: { x: 0, y: 9, w: 12, h: 3 },
    },
  },

  {
    positions: {
      status: { x: 0, y: 0, w: 12, h: 1 },
      connection: { x: 0, y: 1, w: 3, h: 3 },
      sim: { x: 3, y: 1, w: 3, h: 3 },
      quick: { x: 6, y: 1, w: 3, h: 3 },
      resources: { x: 9, y: 1, w: 3, h: 7 },
      speed: { x: 0, y: 4, w: 9, h: 4 },
      temperature: { x: 0, y: 8, w: 12, h: 1 },
    },
  },

  {
    positions: {
      status: { x: 0, y: 0, w: 12, h: 1 },
      quick: { x: 0, y: 1, w: 3, h: 3 },
      connection: { x: 3, y: 1, w: 3, h: 3 },
      sim: { x: 6, y: 1, w: 3, h: 3 },
      resources: { x: 9, y: 1, w: 3, h: 7 },
      speed: { x: 0, y: 4, w: 9, h: 5 },
      temperature: { x: 0, y: 9, w: 12, h: 1 },
    },
  },

  {
    positions: {
      status: { x: 0, y: 0, w: 6, h: 1 },
      quick: { x: 0, y: 1, w: 3, h: 2 },
      connection: { x: 3, y: 1, w: 3, h: 2 },
      sim: { x: 6, y: 0, w: 3, h: 3 },
      resources: { x: 9, y: 0, w: 3, h: 8 },
      speed: { x: 0, y: 3, w: 9, h: 5 },
      temperature: { x: 0, y: 8, w: 12, h: 1 },
    },
  },

  {
    positions: {
      status: { x: 0, y: 0, w: 6, h: 4 },
      quick: { x: 6, y: 0, w: 3, h: 2 },
      connection: { x: 9, y: 0, w: 3, h: 2 },
      sim: { x: 6, y: 2, w: 6, h: 2 },
      resources: { x: 8, y: 4, w: 4, h: 5 },
      speed: { x: 0, y: 4, w: 8, h: 5 },
      temperature: { x: 0, y: 9, w: 12, h: 2 },
    },
  },

  {
    positions: {
      status: { x: 0, y: 0, w: 6, h: 3 },
      quick: { x: 6, y: 0, w: 3, h: 2 },
      connection: { x: 9, y: 0, w: 3, h: 2 },
      sim: { x: 6, y: 2, w: 6, h: 1 },
      resources: { x: 8, y: 3, w: 4, h: 5 },
      speed: { x: 0, y: 3, w: 8, h: 5 },
      temperature: { x: 0, y: 8, w: 12, h: 2 },
    },
  },

  {
    positions: {
      status: { x: 0, y: 0, w: 4, h: 2 },
      publicIp: { x: 4, y: 0, w: 3, h: 2 },
      connection: { x: 7, y: 0, w: 3, h: 2 },
      quick: { x: 10, y: 0, w: 2, h: 2 },
      sms: { x: 0, y: 2, w: 12, h: 2 },
      speed: { x: 0, y: 4, w: 7, h: 5 },
      resources: { x: 7, y: 4, w: 5, h: 5 },
    },
  },

  {
    positions: {
      status: { x: 0, y: 0, w: 6, h: 2 },
      connection: { x: 6, y: 0, w: 3, h: 2 },
      quick: { x: 9, y: 0, w: 3, h: 2 },
      speed: { x: 0, y: 2, w: 8, h: 5 },
      resources: { x: 8, y: 2, w: 4, h: 5 },
      sms: { x: 0, y: 7, w: 12, h: 2 },
      temperature: { x: 0, y: 9, w: 12, h: 2 },
    },
  },

  {
    positions: {
      status: { x: 0, y: 0, w: 4, h: 2 },
      publicIp: { x: 4, y: 0, w: 3, h: 2 },
      connection: { x: 7, y: 0, w: 3, h: 2 },
      quick: { x: 10, y: 0, w: 2, h: 2 },
      sms: { x: 0, y: 2, w: 12, h: 2 },
      speed: { x: 0, y: 4, w: 9, h: 5 },
      resources: { x: 9, y: 4, w: 3, h: 5 },
    },
  },

  {
    positions: {
      status: { x: 0, y: 0, w: 4, h: 2 },
      publicIp: { x: 4, y: 0, w: 2, h: 2 },
      connection: { x: 6, y: 0, w: 3, h: 2 },
      quick: { x: 0, y: 2, w: 2, h: 2 },
      sms: { x: 2, y: 2, w: 7, h: 2 },
      resources: { x: 9, y: 0, w: 3, h: 5 },
      speed: { x: 0, y: 4, w: 9, h: 5 },
    },

    preserveNewCards: true,
  },

  // 3.6.1 默认布局（顶部四卡 + sms 12×2 + 底部三卡）
  {
    positions: {
      status: { x: 0, y: 0, w: 4, h: 2 },
      publicIp: { x: 4, y: 0, w: 3, h: 2 },
      connection: { x: 7, y: 0, w: 3, h: 2 },
      quick: { x: 10, y: 0, w: 2, h: 2 },
      sms: { x: 0, y: 2, w: 12, h: 2 },
      speed: { x: 0, y: 4, w: 6, h: 5 },
      traffic: { x: 6, y: 4, w: 3, h: 5 },
      resources: { x: 9, y: 4, w: 3, h: 5 },
    },
  },

  // 3.6.2-test 默认布局（公网出口 2×2 左上、移动网络 4×2、系统资源 3×4 右上）
  // 同时匹配设备当时保存的同坐标手动排布，升级到 3.6.3 时迁移为新的 3+3 顶部排布
  {
    positions: {
      publicIp: { x: 0, y: 0, w: 2, h: 2 },
      status: { x: 2, y: 0, w: 4, h: 2 },
      connection: { x: 6, y: 0, w: 3, h: 2 },
      quick: { x: 0, y: 2, w: 2, h: 2 },
      sms: { x: 2, y: 2, w: 7, h: 2 },
      resources: { x: 9, y: 0, w: 3, h: 4 },
      speed: { x: 0, y: 4, w: 9, h: 5 },
      traffic: { x: 9, y: 4, w: 3, h: 4 },
    },
  },
]

const matchesLayout = (
  layout: DashboardLayoutItem[],
  positions: Record<string, { x: number; y: number; w: number; h: number }>
) => (
  Object.entries(positions).every(([id, legacy]) => {
    const current = layout.find((layoutItem) => layoutItem.id === id)
    return Boolean(
      current &&
      current.x === legacy.x &&
      current.y === legacy.y &&
      current.w === legacy.w &&
      current.h === legacy.h
    )
  })
)

const migrateLegacyDefaultLayout = (layout: DashboardLayoutItem[]): DashboardLayoutItem[] => {
  const matched = LEGACY_DEFAULT_LAYOUTS.find((template) => matchesLayout(layout, template.positions))

  if (!matched) return layout

  const nextLayout = layout.map((item) => {
    const nextDefault = DEFAULT_DASHBOARD_LAYOUT.find((defaultItem) => defaultItem.id === item.id)
    return nextDefault
      ? {
        ...item,
        x: nextDefault.x,
        y: nextDefault.y,
        w: nextDefault.w,
        h: nextDefault.h,
        minW: nextDefault.minW,
        minH: nextDefault.minH,
      }
      : item
  })

  if (!matched.preserveNewCards) return nextLayout

  // 保留型迁移：仅调整旧卡片坐标，新增卡片（如流量统计）沿用默认位置
  const existingIds = new Set(nextLayout.map((item) => item.id))
  const extraCards = DEFAULT_DASHBOARD_LAYOUT.filter((item) => !existingIds.has(item.id))
  return [...nextLayout, ...extraCards.map((item) => ({ ...item }))]
}

const DashboardLayoutContext = createContext<DashboardLayoutContextType | undefined>(undefined)

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

const cloneLayout = (layout: DashboardLayoutItem[]) => layout.map((item) => ({ ...item }))

const cloneWidgets = (widgets: DashboardCustomWidget[]) => widgets.map((widget) => ({ ...widget }))

export const isCustomCardId = (id: DashboardCardId): id is DashboardCustomCardId => id.startsWith('custom-')

const createCustomId = (): DashboardCustomCardId => {
  const randomId = typeof globalThis.crypto?.randomUUID === 'function'
    ? globalThis.crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

  return `custom-${randomId}`
}

const sanitizeText = (value: unknown, fallback = '', limit = TEXT_WIDGET_CONTENT_LIMIT) => {
  return typeof value === 'string' ? value.slice(0, limit) : fallback
}

const sanitizeWidgetContent = (type: DashboardCustomWidgetType, value: unknown, fallback = '') => {
  return sanitizeText(
    value,
    fallback,
    type === 'image' ? IMAGE_WIDGET_CONTENT_LIMIT : TEXT_WIDGET_CONTENT_LIMIT
  )
}

const createCustomLayoutItem = (
  id: DashboardCustomCardId,
  layout: DashboardLayoutItem[]
): DashboardLayoutItem => {
  const width = CUSTOM_WIDGET_DEFAULT_SIZE.w
  const height = CUSTOM_WIDGET_DEFAULT_SIZE.h

  for (let y = 0; y <= DASHBOARD_GRID_MAX_ROWS - height; y += 1) {
    for (let x = 0; x <= DASHBOARD_GRID_COLUMNS - width; x += 1) {
      const candidate: DashboardLayoutItem = {
        id,
        x,
        y,
        w: width,
        h: height,
        minW: CUSTOM_WIDGET_MIN_SIZE.w,
        minH: CUSTOM_WIDGET_MIN_SIZE.h,
      }
      const hasCollision = layout.some((item) => (
        candidate.x < item.x + item.w &&
        candidate.x + candidate.w > item.x &&
        candidate.y < item.y + item.h &&
        candidate.y + candidate.h > item.y
      ))

      if (!hasCollision) return candidate
    }
  }

  return {
    id,
    x: 0,
    y: clamp(Math.max(...layout.map((item) => item.y + item.h), 0), 0, DASHBOARD_GRID_MAX_ROWS - height),
    w: width,
    h: height,
    minW: CUSTOM_WIDGET_MIN_SIZE.w,
    minH: CUSTOM_WIDGET_MIN_SIZE.h,
  }
}

const readNumber = (value: unknown, fallback: number) => {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

const serializeLayout = (layout: DashboardLayoutItem[]) => (
  JSON.stringify(
    layout
      .map(({ id, x, y, w, h }) => ({ id, x, y, w, h }))
      .sort((a, b) => a.id.localeCompare(b.id))
  )
)

const serializeWidgets = (widgets: DashboardCustomWidget[]) => (
  JSON.stringify(
    widgets
      .map(({ id, type, title, content }) => ({ id, type, title, content }))
      .sort((a, b) => a.id.localeCompare(b.id))
  )
)

const sanitizeWidgets = (widgets: unknown): DashboardCustomWidget[] => {
  if (!Array.isArray(widgets)) return []

  return widgets
    .filter((widget): widget is Record<string, unknown> => Boolean(widget) && typeof widget === 'object')
    .map((widget) => {
      const rawId = sanitizeText(widget.id)
      const id = isCustomCardId(rawId as DashboardCardId)
        ? rawId as DashboardCustomCardId
        : createCustomId()
      const type = widget.type === 'image' ? 'image' : 'text'

      return {
        id,
        type,
        title: sanitizeText(widget.title, type === 'image' ? '图片' : '文本').slice(0, 40),
        content: sanitizeWidgetContent(type, widget.content),
      }
    })
}

const sanitizeLayout = (
  layout: DashboardLayoutItem[] | null | undefined,
  widgets: DashboardCustomWidget[] = []
) => {
  const savedById = new Map<DashboardCardId, Partial<DashboardLayoutItem>>()
  const customDefaults = widgets.map((widget) => ({
    id: widget.id,
    x: 0,
    y: 0,
    w: CUSTOM_WIDGET_DEFAULT_SIZE.w,
    h: CUSTOM_WIDGET_DEFAULT_SIZE.h,
    minW: CUSTOM_WIDGET_MIN_SIZE.w,
    minH: CUSTOM_WIDGET_MIN_SIZE.h,
  }))
  const defaultLayout = [...DEFAULT_DASHBOARD_LAYOUT, ...customDefaults]

  layout?.forEach((item) => {
    if (defaultLayout.some((defaultItem) => defaultItem.id === item.id)) {
      savedById.set(item.id, item)
    }
  })

  const sanitizedLayout = defaultLayout.map((defaultItem) => {
    const saved = savedById.get(defaultItem.id)
    const width = clamp(readNumber(saved?.w, defaultItem.w), defaultItem.minW, DASHBOARD_GRID_COLUMNS)
    const height = clamp(readNumber(saved?.h, defaultItem.h), defaultItem.minH, DASHBOARD_GRID_MAX_ROWS)

    return {
      ...defaultItem,
      w: width,
      h: height,
      x: clamp(readNumber(saved?.x, defaultItem.x), 0, DASHBOARD_GRID_COLUMNS - width),
      y: clamp(readNumber(saved?.y, defaultItem.y), 0, DASHBOARD_GRID_MAX_ROWS - height),
    }
  })

  return sanitizedLayout.map((item) => (
    isCustomCardId(item.id) && !savedById.has(item.id)
      ? createCustomLayoutItem(item.id, sanitizedLayout.filter((layoutItem) => layoutItem.id !== item.id))
      : item
  ))
}

const readSavedSnapshot = (): DashboardLayoutSnapshot => {
  if (typeof window === 'undefined') {
    return { layout: cloneLayout(DEFAULT_DASHBOARD_LAYOUT), widgets: [] }
  }

  try {
    const raw = window.localStorage.getItem(DASHBOARD_LAYOUT_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DashboardLayoutSnapshot>
      const widgets = sanitizeWidgets(parsed.widgets)
      return {
        layout: sanitizeLayout(
          migrateLegacyDefaultLayout(Array.isArray(parsed.layout) ? parsed.layout : []),
          widgets
        ),
        widgets,
      }
    }

    for (const legacyKey of LEGACY_DASHBOARD_LAYOUT_STORAGE_KEYS) {
      const legacyRaw = window.localStorage.getItem(legacyKey)
      if (legacyRaw) {
        return {
          layout: sanitizeLayout(
            migrateLegacyDefaultLayout(JSON.parse(legacyRaw) as DashboardLayoutItem[])
          ),
          widgets: [],
        }
      }
    }

    return { layout: cloneLayout(DEFAULT_DASHBOARD_LAYOUT), widgets: [] }
  } catch (error) {
    console.warn('Failed to load dashboard layout:', error)
    return { layout: cloneLayout(DEFAULT_DASHBOARD_LAYOUT), widgets: [] }
  }
}

const hasLegacyDashboardSnapshot = () => {
  if (typeof window === 'undefined') return false
  return LEGACY_DASHBOARD_LAYOUT_STORAGE_KEYS.some((key) => Boolean(window.localStorage.getItem(key)))
}

const removeLegacyDashboardSnapshot = () => {
  if (typeof window === 'undefined') return
  LEGACY_DASHBOARD_LAYOUT_STORAGE_KEYS.forEach((key) => window.localStorage.removeItem(key))
}

const toPersistedDashboardSnapshot = (
  layout: DashboardLayoutItem[],
  widgets: DashboardCustomWidget[]
) => ({
  layout: JSON.parse(serializeLayout(layout)) as unknown,
  widgets: JSON.parse(serializeWidgets(widgets)) as unknown,
})

const parseDeviceDashboardSnapshot = (value: unknown): DashboardLayoutSnapshot | null => {
  if (!value || typeof value !== 'object') return null

  const candidate = value as { layout?: unknown; widgets?: unknown }
  if (!Array.isArray(candidate.layout) && !Array.isArray(candidate.widgets)) return null

  const widgets = sanitizeWidgets(candidate.widgets)
  const rawLayout = Array.isArray(candidate.layout)
    ? candidate.layout as DashboardLayoutItem[]
    : []
  // 先按原始保存坐标匹配历史默认布局并迁移，再按新默认尺寸做最小/最大约束，
  // 避免旧布局的 h/w 先被新 minH/minW 改写后匹配不到迁移模板。
  const layout = sanitizeLayout(migrateLegacyDefaultLayout(rawLayout), widgets)

  return { layout, widgets }
}

export function DashboardLayoutProvider({ children }: { children: ReactNode }) {
  const [editMode, setEditMode] = useState(false)
  const [savedSnapshot, setSavedSnapshot] = useState<DashboardLayoutSnapshot>(readSavedSnapshot)
  const [widgets, setWidgets] = useState<DashboardCustomWidget[]>(() => cloneWidgets(savedSnapshot.widgets))
  const [layout, setLayoutState] = useState<DashboardLayoutItem[]>(() => cloneLayout(savedSnapshot.layout))
  const [editingWidgetId, setEditingWidgetId] = useState<DashboardCustomCardId | null>(null)

  useEffect(() => {
    let cancelled = false

    api.getUiPreferences()
      .then((response) => {
        if (cancelled) return

        const deviceSnapshot = parseDeviceDashboardSnapshot(response.data?.dashboard_layout)
        const nextSnapshot = deviceSnapshot ?? readSavedSnapshot()

        setSavedSnapshot({
          layout: cloneLayout(nextSnapshot.layout),
          widgets: cloneWidgets(nextSnapshot.widgets),
        })
        setWidgets(cloneWidgets(nextSnapshot.widgets))
        setLayoutState(cloneLayout(nextSnapshot.layout))

        if (deviceSnapshot) {
          removeLegacyDashboardSnapshot()
          return
        }

        if (hasLegacyDashboardSnapshot()) {
          void api.updateUiPreferences({
            dashboard_layout: toPersistedDashboardSnapshot(nextSnapshot.layout, nextSnapshot.widgets),
          })
            .then(removeLegacyDashboardSnapshot)
            .catch((error) => console.warn('Failed to migrate dashboard layout:', error))
        }
      })
      .catch((error) => {
        console.warn('Failed to load dashboard layout from device:', error)
      })

    return () => {
      cancelled = true
    }
  }, [])

  const setLayout = useCallback((nextLayout: DashboardLayoutItem[]) => {
    setLayoutState(sanitizeLayout(nextLayout, widgets))
  }, [widgets])

  const addCustomWidget = useCallback((type: DashboardCustomWidgetType) => {
    const id = createCustomId()
    const widget: DashboardCustomWidget = {
      id,
      type,
      title: type === 'image' ? '图片' : '文本',
      content: '',
    }

    setWidgets((currentWidgets) => [...currentWidgets, widget])
    setLayoutState((currentLayout) => {
      const nextLayout = cloneLayout(currentLayout)
      return [...nextLayout, createCustomLayoutItem(id, nextLayout)]
    })
    setEditingWidgetId(id)
  }, [])

  const updateCustomWidget = useCallback((
    id: DashboardCustomCardId,
    patch: Partial<Omit<DashboardCustomWidget, 'id'>>
  ) => {
    setWidgets((currentWidgets) => currentWidgets.map((widget) => (
      widget.id === id
        ? (() => {
          const type = patch.type === 'image' || patch.type === 'text' ? patch.type : widget.type

          return {
            ...widget,
            ...patch,
            type,
            title: sanitizeText(patch.title, widget.title).slice(0, 40),
            content: sanitizeWidgetContent(type, patch.content, widget.content),
          }
        })()
        : widget
    )))
  }, [])

  const removeCustomWidget = useCallback((id: DashboardCustomCardId) => {
    setWidgets((currentWidgets) => currentWidgets.filter((widget) => widget.id !== id))
    setLayoutState((currentLayout) => currentLayout.filter((item) => item.id !== id))
    setEditingWidgetId((currentId) => (currentId === id ? null : currentId))
  }, [])

  const saveLayout = useCallback(() => {
    setLayoutState((currentLayout) => {
      const nextLayout = sanitizeLayout(currentLayout, widgets)
      const nextSnapshot = {
        layout: nextLayout,
        widgets,
      }
      setSavedSnapshot(nextSnapshot)

      void api.updateUiPreferences({
        dashboard_layout: toPersistedDashboardSnapshot(nextLayout, widgets),
      })
        .then(removeLegacyDashboardSnapshot)
        .catch((error) => console.warn('Failed to save dashboard layout:', error))

      return cloneLayout(nextLayout)
    })
    setEditMode(false)
    setEditingWidgetId(null)
  }, [widgets])

  const resetLayout = useCallback(() => {
    setWidgets(cloneWidgets(savedSnapshot.widgets))
    setLayoutState(cloneLayout(savedSnapshot.layout))
    setEditMode(false)
    setEditingWidgetId(null)
  }, [savedSnapshot])

  const isDirty = serializeLayout(layout) !== serializeLayout(savedSnapshot.layout) ||
    serializeWidgets(widgets) !== serializeWidgets(savedSnapshot.widgets)

  const value = useMemo(
    () => ({
      editMode,
      setEditMode,
      isDirty,
      layout,
      setLayout,
      widgets,
      addCustomWidget,
      updateCustomWidget,
      removeCustomWidget,
      editingWidgetId,
      setEditingWidgetId,
      saveLayout,
      resetLayout,
    }),
    [
      addCustomWidget,
      editMode,
      editingWidgetId,
      isDirty,
      layout,
      removeCustomWidget,
      resetLayout,
      saveLayout,
      setLayout,
      updateCustomWidget,
      widgets,
    ]
  )

  return (
    <DashboardLayoutContext.Provider value={value}>
      {children}
    </DashboardLayoutContext.Provider>
  )
}

export const useDashboardLayout = () => {
  const context = useContext(DashboardLayoutContext)
  if (!context) {
    throw new Error('useDashboardLayout must be used within DashboardLayoutProvider')
  }
  return context
}
