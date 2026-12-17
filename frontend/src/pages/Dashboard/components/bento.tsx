/* eslint-disable react-refresh/only-export-components */
import type { ReactNode } from 'react'
import { Box, Switch, Typography, useTheme } from '@mui/material'
import { alpha } from '@mui/material/styles'

export type ThresholdState = 'ok' | 'warn' | 'orange' | 'danger'

export const THRESHOLD_LABELS: Record<ThresholdState, string> = {
  ok: '正常',
  warn: '偏高',
  orange: '预警',
  danger: '告警',
}

const STATE_COLORS: Record<ThresholdState, { light: string; dark: string }> = {
  ok: { light: '#16A34A', dark: '#4ADE80' },
  warn: { light: '#F59E0B', dark: '#FBBF24' },
  orange: { light: '#F97316', dark: '#FB923C' },
  danger: { light: '#DC2626', dark: '#F87171' },
}

const STATE_SEVERITY: Record<ThresholdState, number> = {
  ok: 0,
  warn: 1,
  orange: 2,
  danger: 3,
}

// CPU / 内存 / 磁盘使用率：<60 正常，60–79 偏高，80–89 预警，≥90 告警
export const getPercentThresholdState = (percent: number): ThresholdState => {
  if (!Number.isFinite(percent)) return 'ok'
  if (percent >= 90) return 'danger'
  if (percent >= 80) return 'orange'
  if (percent >= 60) return 'warn'
  return 'ok'
}

// 温度独立阈值（°C）：<60 正常，60–69 偏高，70–79 预警，≥80 告警
export const getTempThresholdState = (temp: number): ThresholdState => {
  if (!Number.isFinite(temp)) return 'ok'
  if (temp >= 80) return 'danger'
  if (temp >= 70) return 'orange'
  if (temp >= 60) return 'warn'
  return 'ok'
}

export const getWorstThresholdState = (states: ThresholdState[]): ThresholdState => (
  states.reduce<ThresholdState>(
    (worst, state) => (STATE_SEVERITY[state] > STATE_SEVERITY[worst] ? state : worst),
    'ok'
  )
)

export const useThresholdColor = (state: ThresholdState) => {
  const theme = useTheme()
  return STATE_COLORS[state][theme.palette.mode === 'dark' ? 'dark' : 'light']
}

export const useSuccessColor = () => {
  const theme = useTheme()
  return STATE_COLORS.ok[theme.palette.mode === 'dark' ? 'dark' : 'light']
}

export function TileIcon({ children, size = 28 }: { children: ReactNode; size?: number }) {
  const theme = useTheme()
  return (
    <Box
      sx={{
        width: size,
        height: size,
        borderRadius: '8px',
        border: '1px solid',
        borderColor: 'divider',
        bgcolor: theme.palette.mode === 'dark' ? 'rgba(255,255,255,0.035)' : '#FAFAFA',
        display: 'inline-grid',
        placeItems: 'center',
        color: 'text.secondary',
        flex: '0 0 auto',
        '& .MuiSvgIcon-root': { fontSize: size * 0.55 },
      }}
    >
      {children}
    </Box>
  )
}

export function TileHeader({
  icon,
  title,
  right,
  marginBottom = 1,
}: {
  icon: ReactNode
  title: string
  right?: ReactNode
  marginBottom?: number
}) {
  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 1,
        mb: marginBottom,
        minWidth: 0,
        flex: '0 0 auto',
      }}
    >
      <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
        <TileIcon>{icon}</TileIcon>
        <Typography
          component="div"
          sx={{
            fontSize: '0.84rem',
            fontWeight: 650,
            letterSpacing: '-0.015em',
            color: 'text.primary',
            lineHeight: 1.2,
            whiteSpace: 'nowrap',
          }}
        >
          {title}
        </Typography>
      </Box>
      {right}
    </Box>
  )
}

/**
 * 轻量胶囊标签（状态、时间、运营商、温湿度等）
 * 默认使用半透明主题色底 + 同色边框；传入 neutral 时使用浅灰底。
 */
export function SoftPill({
  children,
  color,
  dot = false,
  icon,
  title,
  height = 22,
  fontSize = '0.66rem',
  filled = true,
  sx,
}: {
  children: ReactNode
  color?: string
  dot?: boolean
  icon?: ReactNode
  title?: string
  height?: number
  fontSize?: string | number
  filled?: boolean
  sx?: Record<string, unknown>
}) {
  const theme = useTheme()
  const accent = color ?? theme.palette.text.secondary
  return (
    <Box
      component="span"
      title={title}
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
        height,
        px: '8px',
        borderRadius: '999px',
        border: '1px solid',
        borderColor: filled ? alpha(accent, 0.26) : 'divider',
        bgcolor: filled ? alpha(accent, 0.08) : (theme.palette.mode === 'dark' ? 'rgba(255,255,255,0.03)' : '#FAFAFA'),
        color: accent,
        fontSize,
        fontWeight: 600,
        lineHeight: 1,
        whiteSpace: 'nowrap',
        flex: '0 0 auto',
        '& .MuiSvgIcon-root': { fontSize: '0.95em' },
        ...sx,
      }}
    >
      {dot && (
        <Box
          component="span"
          sx={{ width: 5, height: 5, borderRadius: '50%', bgcolor: 'currentColor', flex: '0 0 auto' }}
        />
      )}
      {icon}
      {children}
    </Box>
  )
}

export function StatusBadge({
  state = 'ok',
  children,
  dot = true,
  title,
  color: customColor,
}: {
  state?: ThresholdState
  children: ReactNode
  dot?: boolean
  title?: string
  /** 自定义状态色（如延迟质量分级），传入后覆盖默认阈值配色 */
  color?: string
}) {
  const theme = useTheme()
  const successColor = useSuccessColor()
  const stateColor = useThresholdColor(state)
  const color = customColor ?? (state === 'ok' ? successColor : stateColor)
  const hasCustomColor = Boolean(customColor)
  const showStateTint = hasCustomColor || state !== 'ok'

  return (
    <Box
      component="span"
      title={title}
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '5px',
        height: 22,
        px: 1,
        borderRadius: '999px',
        border: '1px solid',
        borderColor: showStateTint ? alpha(color, 0.34) : 'divider',
        bgcolor: showStateTint
          ? alpha(color, 0.08)
          : (theme.palette.mode === 'dark' ? 'rgba(255,255,255,0.035)' : '#FAFAFA'),
        color: showStateTint ? color : 'text.secondary',
        fontSize: '0.66rem',
        fontWeight: 550,
        lineHeight: 1,
        whiteSpace: 'nowrap',
        flex: '0 0 auto',
      }}
    >
      {dot && (
        <Box
          component="span"
          className={state === 'danger' ? 'status-breathe' : undefined}
          sx={{
            width: 5,
            height: 5,
            borderRadius: '50%',
            bgcolor: color,
            flex: '0 0 auto',
          }}
        />
      )}
      {children}
    </Box>
  )
}

export function StateTag({ state, label }: { state: ThresholdState; label?: string }) {
  const color = useThresholdColor(state)
  return (
    <Box
      component="span"
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        height: 17,
        px: '5px',
        borderRadius: '999px',
        fontSize: '0.55rem',
        fontWeight: 600,
        lineHeight: 1,
        whiteSpace: 'nowrap',
        color,
        bgcolor: alpha(color, 0.11),
        border: `1px solid ${alpha(color, 0.24)}`,
        flex: '0 0 auto',
      }}
    >
      {label ?? THRESHOLD_LABELS[state]}
    </Box>
  )
}

export function BentoProgress({
  value,
  state = 'ok',
  height = 6,
  sx,
}: {
  value: number
  state?: ThresholdState
  height?: number
  sx?: Record<string, unknown>
}) {
  const theme = useTheme()
  const color = useThresholdColor(state)
  const width = Math.min(100, Math.max(0, Number.isFinite(value) ? value : 0))

  return (
    <Box
      sx={{
        height,
        borderRadius: '999px',
        bgcolor: theme.palette.mode === 'dark' ? '#27272A' : '#F4F4F5',
        overflow: 'hidden',
        ...sx,
      }}
    >
      <Box
        className={state === 'danger' ? 'status-breathe' : undefined}
        sx={{
          display: 'block',
          height: '100%',
          width: `${width}%`,
          borderRadius: '999px',
          bgcolor: color,
          transition: 'width 350ms ease, background-color 200ms ease',
        }}
      />
    </Box>
  )
}

export function BentoSwitch({
  checked,
  onChange,
}: {
  checked: boolean
  onChange: () => void
}) {
  const theme = useTheme()
  const green = theme.palette.mode === 'dark' ? '#4ADE80' : '#16A34A'
  const trackOff = theme.palette.mode === 'dark' ? '#3F3F46' : '#E4E4E7'

  return (
    <Switch
      checked={checked}
      onChange={onChange}
      disableRipple
      inputProps={{ 'aria-label': checked ? '关闭' : '开启' }}
      sx={{
        width: 34,
        height: 20,
        p: 0,
        flex: '0 0 auto',
        '& .MuiSwitch-switchBase': {
          p: '2px',
          color: '#fff',
          '&.Mui-checked': {
            transform: 'translateX(14px)',
            color: '#fff',
            '& + .MuiSwitch-track': {
              backgroundColor: green,
              opacity: 1,
              borderColor: green,
            },
          },
          '&.Mui-focusVisible .MuiSwitch-thumb': {
            outline: `2px solid ${alpha(green, 0.35)}`,
            outlineOffset: '1px',
          },
        },
        '& .MuiSwitch-thumb': {
          width: 16,
          height: 16,
          backgroundColor: '#fff',
          boxShadow: '0 1px 2px rgba(0,0,0,0.22)',
        },
        '& .MuiSwitch-track': {
          borderRadius: '999px',
          backgroundColor: trackOff,
          border: `1px solid ${theme.palette.mode === 'dark' ? '#52525B' : '#D4D4D8'}`,
          opacity: 1,
        },
      }}
    />
  )
}

export function MetaChip({ children }: { children: ReactNode }) {
  const theme = useTheme()
  return (
    <Box
      component="span"
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '5px',
        height: 23,
        px: 1,
        borderRadius: '6px',
        border: '1px solid',
        borderColor: 'divider',
        bgcolor: theme.palette.mode === 'dark' ? 'rgba(255,255,255,0.03)' : '#FAFAFA',
        fontSize: '0.65rem',
        color: 'text.secondary',
        whiteSpace: 'nowrap',
      }}
    >
      {children}
    </Box>
  )
}
