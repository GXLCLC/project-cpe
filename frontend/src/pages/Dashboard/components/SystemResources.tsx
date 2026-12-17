import { Box, Card, CardContent, Typography, useTheme } from '@mui/material'
import { useEffect, useState } from 'react'
import { Memory as MemoryIcon, SimCard, Thermostat } from '@mui/icons-material'
import { formatBytes } from '../utils'
import {
  BentoProgress,
  SoftPill,
  StatusBadge,
  THRESHOLD_LABELS,
  TileIcon,
  getPercentThresholdState,
  getTempThresholdState,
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

function SimField({ label, value }: { label: string; value: string }) {
  return (
    <Box
      component="span"
      sx={{
        display: 'inline-flex',
        alignItems: 'baseline',
        gap: '5px',
        whiteSpace: 'nowrap',
        lineHeight: 1.15,
        minWidth: 0,
      }}
    >
      <Box component="em" sx={{ fontStyle: 'normal', fontSize: '0.62rem', color: 'text.secondary' }}>
        {label}
      </Box>
      <Box
        component="b"
        sx={{
          fontSize: '0.7rem',
          fontWeight: 650,
          color: 'text.primary',
          fontVariantNumeric: 'tabular-nums',
          fontFamily: '"Geist Mono", "Cascadia Mono", Consolas, monospace',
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
      gap={0.75}
      sx={{ mb: '5px', minWidth: 0 }}
    >
      <Box display="inline-flex" alignItems="baseline" gap="8px" sx={{ minWidth: 0 }}>
        <Typography
          component="span"
          sx={{ fontSize: '0.8rem', fontWeight: 650, color: 'text.primary', whiteSpace: 'nowrap', lineHeight: 1.2 }}
        >
          {label}
        </Typography>
        {meta && (
          <Typography
            component="span"
            noWrap
            sx={{ fontSize: '0.64rem', color: 'text.secondary', lineHeight: 1.2, minWidth: 0 }}
          >
            {meta}
          </Typography>
        )}
      </Box>
      <Typography
        component="span"
        sx={{
          fontSize: '0.78rem',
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
      sx={{ minWidth: 0, minHeight: 19 }}
    >
      <Typography
        component="span"
        noWrap
        title={disk.mount_point}
        sx={{
          fontSize: '0.7rem',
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
          fontSize: '0.68rem',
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
  const tempState = mainTemp !== null ? getTempThresholdState(mainTemp) : 'ok'
  const tempColor = useThresholdColor(tempState)
  const tempTextColor = mainTemp === null || tempState === 'ok' ? theme.palette.text.primary : tempColor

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
  const memoryMeta = memory
    ? `已用 ${formatBytes(memory.used_bytes)} / 可用 ${formatBytes(memory.available_bytes)}`
    : undefined

  const simPresent = Boolean(simInfo?.present)
  const phoneText = maskPhone(simInfo?.phone_numbers?.[0] || '')
  const iccidText = maskTail(simInfo?.iccid || '', 4, 4)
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
          p: '13px 16px !important',
        }}
      >
        {/* 标题行：左侧图标+标题，右侧温度胶囊 + 总体状态 */}
        <Box
          display="flex"
          alignItems="center"
          justifyContent="space-between"
          gap={1}
          sx={{ mb: 0.75, minWidth: 0, flex: '0 0 auto' }}
        >
          <Box display="inline-flex" alignItems="center" gap="8px" sx={{ minWidth: 0 }}>
            <TileIcon><MemoryIcon /></TileIcon>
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
              系统资源
            </Typography>
          </Box>
          <Box display="inline-flex" alignItems="center" gap="6px" sx={{ flex: '0 0 auto' }}>
            <SoftPill
              filled={false}
              height={24}
              fontSize="0.68rem"
              sx={{ px: '9px', gap: '5px', color: tempTextColor }}
            >
              <Thermostat sx={{ fontSize: 14, color: tempState === 'ok' ? 'text.secondary' : tempColor }} />
              <Box component="span" sx={{ fontWeight: 650, color: tempTextColor, fontVariantNumeric: 'tabular-nums' }}>
                {mainTemp !== null ? `${mainTemp.toFixed(0)}°C` : '-'}
              </Box>
            </SoftPill>
            <StatusBadge state={overallState}>{THRESHOLD_LABELS[overallState]}</StatusBadge>
          </Box>
        </Box>

        {/* 本地时间 + 运行时间 */}
        <Box
          display="flex"
          alignItems="center"
          gap="6px"
          sx={{ mb: 1, color: 'text.secondary', fontSize: '0.68rem', lineHeight: 1.25, flex: '0 0 auto' }}
        >
          <Typography component="span" sx={{ fontSize: 'inherit', fontVariantNumeric: 'tabular-nums' }}>
            {formatUtc8Clock(now)}
          </Typography>
          <Box component="span">·</Box>
          <Typography component="span" noWrap sx={{ fontSize: 'inherit' }}>
            已运行 {uptime}
          </Typography>
        </Box>

        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: '9px',
            overflow: 'hidden',
          }}
        >
          <Box>
            <ResourceHead
              label="CPU"
              meta={`${cpuLoad?.core_count ?? '-'} 核 · 负载 ${formatLoad(cpuLoad?.load_1min)} / ${formatLoad(cpuLoad?.load_5min)} / ${formatLoad(cpuLoad?.load_15min)}`}
              value={`${cpuPercent.toFixed(0)}%`}
              state={cpuState}
            />
            <BentoProgress value={cpuPercent} state={cpuState} height={6} />
          </Box>

          <Box>
            <ResourceHead
              label="内存"
              meta={memoryMeta}
              value={`${memoryPercent.toFixed(0)}%`}
              state={memoryState}
            />
            <BentoProgress value={memoryPercent} state={memoryState} height={6} />
          </Box>

          {visibleDisks.length > 0 && (
            <Box>
              <Box display="flex" alignItems="center" justifyContent="space-between" sx={{ mb: '5px' }}>
                <Typography component="span" sx={{ fontSize: '0.8rem', fontWeight: 650, color: 'text.primary', lineHeight: 1.2 }}>
                  磁盘
                </Typography>
                {allDisks.length > visibleDisks.length && (
                  <Typography component="span" sx={{ fontSize: '0.62rem', color: 'text.secondary', lineHeight: 1.2 }}>
                    已跳过 {allDisks.length - visibleDisks.length} 个临时挂载
                  </Typography>
                )}
              </Box>
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                  columnGap: '14px',
                  rowGap: '4px',
                }}
              >
                {visibleDisks.map((disk) => (
                  <DiskRow key={`${disk.mount_point}-${disk.fs_type}`} disk={disk} />
                ))}
              </Box>
            </Box>
          )}
        </Box>

        {/* SIM 卡信息：底部独立区块 */}
        <Box
          sx={{
            mt: 'auto',
            pt: 1,
            borderTop: '1px solid',
            borderColor: 'divider',
            flex: '0 0 auto',
            minWidth: 0,
          }}
        >
          <Box display="flex" alignItems="center" gap="6px" sx={{ mb: '6px', minWidth: 0 }}>
            <Box
              component="span"
              sx={{
                width: 22,
                height: 22,
                borderRadius: '6px',
                border: '1px solid',
                borderColor: 'divider',
                bgcolor: isDark ? 'rgba(255,255,255,0.035)' : '#FAFAFA',
                display: 'inline-grid',
                placeItems: 'center',
                color: 'text.secondary',
                flex: '0 0 auto',
              }}
            >
              <SimCard sx={{ fontSize: 13 }} />
            </Box>
            <Typography
              component="span"
              sx={{ fontSize: '0.74rem', fontWeight: 650, color: 'text.primary', lineHeight: 1.2, whiteSpace: 'nowrap' }}
            >
              SIM 卡信息
            </Typography>
            <SoftPill color={simStatusColor} dot height={20} fontSize="0.62rem">
              {simPresent ? '已插入' : '未插入'}
            </SoftPill>
          </Box>

          <Box
            display="flex"
            alignItems="center"
            columnGap="9px"
            rowGap="3px"
            sx={{ flexWrap: 'wrap', minWidth: 0 }}
          >
            <SimField label="号码" value={phoneText} />
            <Box component="span" sx={{ width: '1px', height: 12, bgcolor: 'divider', flex: '0 0 auto' }} />
            <SimField label="MCC/MNC" value={mccMncText} />
            <Box component="span" sx={{ width: '1px', height: 12, bgcolor: 'divider', flex: '0 0 auto' }} />
            <SimField label="ICCID" value={iccidText} />
          </Box>
        </Box>
      </CardContent>
    </Card>
  )
}
