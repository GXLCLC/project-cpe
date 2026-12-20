import { Box, Card, CardContent, IconButton, Tooltip, Typography, useTheme } from '@mui/material'
import { useEffect, useState } from 'react'
import {
  Memory as MemoryIcon,
  SimCard,
  Thermostat,
  Visibility,
  VisibilityOff,
} from '@mui/icons-material'
import { formatBytes } from '../utils'
import {
  BentoProgress,
  SoftPill,
  StatusBadge,
  THRESHOLD_LABELS,
  TileIcon,
  getPercentThresholdState,
  getWorstThresholdState,
  useThresholdColor,
  type ThresholdState,
} from './bento'
import type { DiskInfo, SimInfo, SystemStatsResponse } from '@/api/types'

interface SystemResourcesProps {
  systemStats: SystemStatsResponse | null
  simInfo?: SimInfo | null
}

const clampProgress = (value: number) => (
  Number.isFinite(value) ? Math.min(Math.max(value, 0), 100) : 0
)

const formatUtc8Clock = (date: Date) => {
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())}`
}

// 右上角温度数值配色阈值（用户指定）：<45℃ 绿 / 45–54.9℃ 橙 / ≥55℃ 红
const TEMP_TEXT_COLORS = {
  cool: '#22863a',
  warm: '#d18800',
  hot: '#cf222e',
} as const

const getTempTextColor = (temp: number) => {
  if (temp < 45) return TEMP_TEXT_COLORS.cool
  if (temp < 55) return TEMP_TEXT_COLORS.warm
  return TEMP_TEXT_COLORS.hot
}

const formatLoad = (value?: number) => (
  typeof value === 'number' && Number.isFinite(value) ? value.toFixed(2) : '-'
)

const maskTail = (value: string, head = 4, tail = 4) => {
  if (!value) return 'N/A'
  if (value.length <= head + tail) return value
  return `${value.slice(0, head)} **** ${value.slice(-tail)}`
}

const maskPhone = (value: string) => {
  const digits = value.replace(/\s+/g, '')
  if (!digits) return 'N/A'
  if (digits.length >= 11) {
    return `${digits.slice(0, 3)} **** ${digits.slice(-4)}`
  }
  if (digits.length >= 7) {
    return `${digits.slice(0, 3)} **** ${digits.slice(-2)}`
  }
  return value
}

function SimRow({ label, value }: { label: string; value: string }) {
  return (
    <Box
      display="flex"
      alignItems="center"
      justifyContent="space-between"
      gap="6px"
      sx={{ minWidth: 0, minHeight: 15 }}
    >
      <Box
        component="em"
        sx={{
          fontStyle: 'normal',
          fontSize: '0.6rem',
          color: 'text.secondary',
          lineHeight: 1.1,
          whiteSpace: 'nowrap',
          flex: '0 0 auto',
        }}
      >
        {label}
      </Box>
      <Box
        component="b"
        title={value}
        sx={{
          fontSize: '0.66rem',
          fontWeight: 650,
          color: 'text.primary',
          fontVariantNumeric: 'tabular-nums',
          fontFamily: '"Geist Mono", "Cascadia Mono", Consolas, monospace',
          lineHeight: 1.1,
          minWidth: 0,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          textAlign: 'right',
        }}
      >
        {value}
      </Box>
    </Box>
  )
}

function ResourceHead({
  label,
  meta,
  value,
  state,
}: {
  label: string
  meta?: string
  value: string
  state: ThresholdState
}) {
  const color = useThresholdColor(state)
  return (
    <Box
      display="flex"
      alignItems="center"
      justifyContent="space-between"
      gap="6px"
      sx={{ mb: '3px', minWidth: 0 }}
    >
      <Box display="inline-flex" alignItems="baseline" gap="5px" sx={{ minWidth: 0 }}>
        <Typography
          component="span"
          sx={{
            fontSize: '0.76rem',
            fontWeight: 650,
            color: 'text.primary',
            whiteSpace: 'nowrap',
            lineHeight: 1.2,
            flex: '0 0 auto',
          }}
        >
          {label}
        </Typography>
        {meta && (
          <Typography
            component="span"
            noWrap
            sx={{ fontSize: '0.6rem', color: 'text.secondary', lineHeight: 1.2, minWidth: 0 }}
          >
            {meta}
          </Typography>
        )}
      </Box>
      <Typography
        component="span"
        sx={{
          fontSize: '0.72rem',
          fontWeight: 650,
          color,
          lineHeight: 1.2,
          fontVariantNumeric: 'tabular-nums',
          whiteSpace: 'nowrap',
          flex: '0 0 auto',
        }}
      >
        {value}
      </Typography>
    </Box>
  )
}

function DiskRow({ disk }: { disk: DiskInfo }) {
  const pct = clampProgress(disk.used_percent)
  const state = getPercentThresholdState(pct)
  const color = useThresholdColor(state)
  return (
    <Box
      display="flex"
      alignItems="center"
      justifyContent="space-between"
      gap="6px"
      title={`${formatBytes(disk.used_bytes)} / ${formatBytes(disk.total_bytes)}`}
      sx={{ minWidth: 0, minHeight: 15 }}
    >
      <Typography
        component="span"
        noWrap
        title={disk.mount_point}
        sx={{
          fontSize: '0.68rem',
          fontWeight: 500,
          color: 'text.primary',
          lineHeight: 1.2,
          minWidth: 0,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {disk.mount_point}
      </Typography>
      <Typography
        component="span"
        sx={{
          fontSize: '0.66rem',
          fontWeight: 650,
          color,
          fontVariantNumeric: 'tabular-nums',
          lineHeight: 1.2,
          whiteSpace: 'nowrap',
          flex: '0 0 auto',
        }}
      >
        {pct.toFixed(0)}%
      </Typography>
    </Box>
  )
}

export function SystemResources({ systemStats, simInfo }: SystemResourcesProps) {
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const [now, setNow] = useState(() => new Date())
  const [showSimInfo, setShowSimInfo] = useState(false)

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const cpuPercent = clampProgress(systemStats?.cpu_load?.load_percent ?? 0)
  const memoryPercent = clampProgress(systemStats?.memory?.used_percent ?? 0)
  const cpuState = getPercentThresholdState(cpuPercent)
  const memoryState = getPercentThresholdState(memoryPercent)

  const allDisks = systemStats?.disk ?? []
  const nonTmpfs = allDisks.filter((disk) => disk.fs_type !== 'tmpfs')
  const visibleDisks = nonTmpfs.length > 0 ? nonTmpfs : allDisks
  const diskStates = visibleDisks.map((disk) => getPercentThresholdState(disk.used_percent))
  const overallState = getWorstThresholdState([cpuState, memoryState, ...diskStates])

  const temperatureSensors = systemStats?.temperature ?? []
  const mainTemp = (() => {
    if (temperatureSensors.length === 0) return null
    const socSensor = temperatureSensors.find((sensor) => sensor.type.includes('soc'))
    return socSensor?.temperature ?? temperatureSensors[0].temperature
  })()
  const tempTextColor = mainTemp !== null ? getTempTextColor(mainTemp) : theme.palette.text.secondary
  const tempDisplay = mainTemp !== null
    ? `${Number.isInteger(mainTemp) ? mainTemp.toFixed(0) : mainTemp.toFixed(1)}°C`
    : '-'

  const cpuLoad = systemStats?.cpu_load
  const uptime = (() => {
    const seconds = systemStats?.uptime?.uptime_seconds
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return '-'
    const days = Math.floor(seconds / 86400)
    const hours = Math.floor((seconds % 86400) / 3600)
    const minutes = Math.floor((seconds % 3600) / 60)
    if (days > 0) return `${days} 天 ${hours} 小时 ${minutes} 分`
    if (hours > 0) return `${hours} 小时 ${minutes} 分`
    return `${minutes} 分`
  })()
  const memory = systemStats?.memory
  // 窄列场景下合并相同单位，避免 1/4 宽度卡片内内存说明被截断
  const memoryMeta = (() => {
    if (!memory) return undefined
    const used = formatBytes(memory.used_bytes)
    const available = formatBytes(memory.available_bytes)
    const usedParts = used.split(' ')
    const availableParts = available.split(' ')
    if (usedParts.length === 2 && availableParts.length === 2 && usedParts[1] === availableParts[1]) {
      return `已用 ${usedParts[0]} / 可用 ${available}`
    }
    return `已用 ${used} / 可用 ${available}`
  })()

  const simPresent = Boolean(simInfo?.present)
  const phoneRaw = simInfo?.phone_numbers?.[0] || ''
  const iccidRaw = simInfo?.iccid || ''
  const phoneText = showSimInfo ? (phoneRaw || 'N/A') : maskPhone(phoneRaw)
  const iccidText = showSimInfo ? (iccidRaw || 'N/A') : maskTail(iccidRaw, 4, 4)
  const mccMncText = `${simInfo?.mcc || '-'} / ${simInfo?.mnc || '-'}`
  const simStatusColor = simPresent
    ? (isDark ? '#4ADE80' : '#16A34A')
    : (isDark ? '#F87171' : '#DC2626')

  return (
    <Card sx={{ height: '100%', minHeight: 0 }}>
      <CardContent
        sx={{
          height: '100%',
          minHeight: 0,
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          p: '10px 12px !important',
        }}
      >
        {/* 标题行：左侧图标+标题，右侧紧凑温度胶囊 + 总体状态 */}
        <Box
          display="flex"
          alignItems="center"
          justifyContent="space-between"
          gap="4px"
          sx={{ mb: 0.45, minWidth: 0, flex: '0 0 auto' }}
        >
          <Box display="inline-flex" alignItems="center" gap="5px" sx={{ minWidth: 0 }}>
            <TileIcon size={19}><MemoryIcon /></TileIcon>
            <Typography
              component="div"
              sx={{
                fontSize: '0.74rem',
                fontWeight: 650,
                letterSpacing: '-0.015em',
                color: 'text.primary',
                lineHeight: 1.2,
                whiteSpace: 'nowrap',
              }}
            >
              系统资源
            </Typography>
          </Box>
          <Box display="inline-flex" alignItems="center" gap="3px" sx={{ flex: '0 0 auto' }}>
            <SoftPill
              filled={false}
              height={21}
              fontSize="0.62rem"
              sx={{ px: '6px', gap: '3px', color: tempTextColor }}
            >
              <Thermostat sx={{ fontSize: 12, color: tempTextColor, opacity: 0.85 }} />
              <Box component="span" sx={{ fontWeight: 650, color: tempTextColor, fontVariantNumeric: 'tabular-nums' }}>
                {tempDisplay}
              </Box>
            </SoftPill>
            <StatusBadge state={overallState}>{THRESHOLD_LABELS[overallState]}</StatusBadge>
          </Box>
        </Box>

        {/* 本地时间 + 运行时间 */}
        <Box
          display="flex"
          alignItems="center"
          gap="4px"
          sx={{
            mb: 0.55,
            color: 'text.secondary',
            fontSize: '0.62rem',
            lineHeight: 1.25,
            flex: '0 0 auto',
            minWidth: 0,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
          }}
        >
          <Typography component="span" sx={{ fontSize: 'inherit', fontVariantNumeric: 'tabular-nums', flex: '0 0 auto' }}>
            {formatUtc8Clock(now)}
          </Typography>
          <Box component="span" sx={{ flex: '0 0 auto' }}>·</Box>
          <Typography component="span" noWrap sx={{ fontSize: 'inherit', minWidth: 0 }}>
            已运行 {uptime}
          </Typography>
        </Box>

        {/* 资源主体：CPU / 内存 / 磁盘（单列紧凑，SIM 紧接其上移） */}
        <Box
          sx={{
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
            minHeight: 0,
            flex: '0 0 auto',
          }}
        >
          <Box>
            <ResourceHead
              label="CPU"
              meta={`${cpuLoad?.core_count ?? '-'} 核 · 负载 ${formatLoad(cpuLoad?.load_1min)}/${formatLoad(cpuLoad?.load_5min)}/${formatLoad(cpuLoad?.load_15min)}`}
              value={`${cpuPercent.toFixed(0)}%`}
              state={cpuState}
            />
            <BentoProgress value={cpuPercent} state={cpuState} height={5} />
          </Box>

          <Box>
            <ResourceHead
              label="内存"
              meta={memoryMeta}
              value={`${memoryPercent.toFixed(0)}%`}
              state={memoryState}
            />
            <BentoProgress value={memoryPercent} state={memoryState} height={5} />
          </Box>

          {visibleDisks.length > 0 && (
            <Box>
              <Box display="flex" alignItems="center" justifyContent="space-between" gap="6px" sx={{ mb: '2px', minWidth: 0 }}>
                <Typography component="span" sx={{ fontSize: '0.76rem', fontWeight: 650, color: 'text.primary', lineHeight: 1.2, flex: '0 0 auto' }}>
                  磁盘
                </Typography>
                {allDisks.length > visibleDisks.length && (
                  <Typography component="span" noWrap sx={{ fontSize: '0.58rem', color: 'text.secondary', lineHeight: 1.2, minWidth: 0 }}>
                    已跳过 {allDisks.length - visibleDisks.length} 个临时挂载
                  </Typography>
                )}
              </Box>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0, minWidth: 0 }}>
                {visibleDisks.map((disk) => (
                  <DiskRow key={`${disk.mount_point}-${disk.fs_type}`} disk={disk} />
                ))}
              </Box>
            </Box>
          )}
        </Box>

        {/* SIM 卡信息：紧跟磁盘列表上移，眼睛按钮切换敏感信息显示 */}
        <Box
          sx={{
            mt: '6px',
            pt: '5px',
            borderTop: '1px solid',
            borderColor: 'divider',
            flex: '0 0 auto',
            minWidth: 0,
          }}
        >
          <Box display="flex" alignItems="center" gap="5px" sx={{ mb: '2px', minWidth: 0 }}>
            <Box
              component="span"
              sx={{
                width: 18,
                height: 18,
                borderRadius: '5px',
                border: '1px solid',
                borderColor: 'divider',
                bgcolor: isDark ? 'rgba(255,255,255,0.035)' : '#FAFAFA',
                display: 'inline-grid',
                placeItems: 'center',
                color: 'text.secondary',
                flex: '0 0 auto',
              }}
            >
              <SimCard sx={{ fontSize: 11 }} />
            </Box>
            <Typography
              component="span"
              sx={{ fontSize: '0.7rem', fontWeight: 650, color: 'text.primary', lineHeight: 1.2, whiteSpace: 'nowrap' }}
            >
              SIM 卡信息
            </Typography>
            <SoftPill color={simStatusColor} dot height={17} fontSize="0.56rem" sx={{ px: '5px', gap: '3px' }}>
              {simPresent ? '已插入' : '未插入'}
            </SoftPill>
            <Tooltip title={showSimInfo ? '隐藏敏感信息' : '显示完整信息'}>
              <IconButton
                size="small"
                color="primary"
                aria-label={showSimInfo ? '隐藏 SIM 卡敏感信息' : '显示 SIM 卡敏感信息'}
                onClick={() => setShowSimInfo((value) => !value)}
                sx={{ ml: 'auto', p: '2px', color: 'primary.main' }}
              >
                {showSimInfo ? <VisibilityOff sx={{ fontSize: 15 }} /> : <Visibility sx={{ fontSize: 15 }} />}
              </IconButton>
            </Tooltip>
          </Box>

          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0, minWidth: 0 }}>
            <SimRow label="号码" value={phoneText} />
            <SimRow label="ICCID" value={iccidText} />
            <SimRow label="MCC / MNC" value={mccMncText} />
          </Box>
        </Box>
      </CardContent>
    </Card>
  )
}
