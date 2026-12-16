import { Box, Card, CardContent, Tooltip, Typography, useTheme } from '@mui/material'
import { useEffect, useState } from 'react'
import { Info, Memory as MemoryIcon, Thermostat, Usb } from '@mui/icons-material'
import { formatBytes } from '../utils'
import {
  BentoProgress,
  MetaChip,
  StateTag,
  StatusBadge,
  THRESHOLD_LABELS,
  TileHeader,
  getPercentThresholdState,
  getTempThresholdState,
  getWorstThresholdState,
  useThresholdColor,
  type ThresholdState,
} from './bento'
import type { DiskInfo, SystemStatsResponse } from '@/api/types'

interface SystemResourcesProps {
  systemStats: SystemStatsResponse | null
}

const clampProgress = (value: number) => (
  Number.isFinite(value) ? Math.min(Math.max(value, 0), 100) : 0
)

const formatUtc8Time = (date: Date) => {
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000)
  const pad = (value: number, length = 2) => String(value).padStart(length, '0')
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())} ` +
    `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())}`
}

const formatLoad = (value?: number) => (
  typeof value === 'number' && Number.isFinite(value) ? value.toFixed(2) : '-'
)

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
      sx={{ mb: '4px', minWidth: 0 }}
    >
      <Box display="inline-flex" alignItems="baseline" gap="6px" sx={{ minWidth: 0 }}>
        <Typography
          component="span"
          sx={{ fontSize: '0.72rem', fontWeight: 600, color: 'text.primary', whiteSpace: 'nowrap', lineHeight: 1.2 }}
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
      <Box display="inline-flex" alignItems="center" gap="5px" sx={{ flex: '0 0 auto' }}>
        <StateTag state={state} />
        <Typography
          component="span"
          sx={{
            fontSize: '0.72rem',
            fontWeight: 600,
            color,
            lineHeight: 1.2,
            fontVariantNumeric: 'tabular-nums',
            whiteSpace: 'nowrap',
          }}
        >
          {value}
        </Typography>
      </Box>
    </Box>
  )
}

function DiskRow({ disk }: { disk: DiskInfo }) {
  const pct = clampProgress(disk.used_percent)
  const state = getPercentThresholdState(pct)
  const color = useThresholdColor(state)
  return (
    <Box sx={{ minWidth: 0 }}>
      <Box
        display="flex"
        alignItems="center"
        justifyContent="space-between"
        gap="6px"
        sx={{ mb: '3px', minWidth: 0 }}
      >
        <Typography
          component="span"
          noWrap
          title={disk.mount_point}
          sx={{
            fontSize: '0.62rem',
            fontWeight: 550,
            fontFamily: '"Geist Mono", "Cascadia Mono", Consolas, monospace',
            color: 'text.primary',
            lineHeight: 1.2,
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {disk.mount_point}
        </Typography>
        <Box display="inline-flex" alignItems="center" gap="5px" sx={{ flex: '0 0 auto' }}>
          <Typography
            component="span"
            noWrap
            sx={{
              fontSize: '0.6rem',
              color: 'text.secondary',
              fontVariantNumeric: 'tabular-nums',
              lineHeight: 1.2,
              whiteSpace: 'nowrap',
            }}
          >
            <Box component="span" sx={{ color, fontWeight: 600 }}>{pct.toFixed(0)}%</Box>
            {' · '}
            {formatBytes(disk.used_bytes)} / {formatBytes(disk.total_bytes)}
          </Typography>
          <StateTag state={state} />
        </Box>
      </Box>
      <BentoProgress value={pct} state={state} height={4} />
    </Box>
  )
}

export function SystemResources({ systemStats }: SystemResourcesProps) {
  const theme = useTheme()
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

  const cpuLoad = systemStats?.cpu_load
  const uptime = systemStats?.uptime?.uptime_formatted || '-'
  const usbMode = systemStats?.usb_mode

  return (
    <Card sx={{ height: '100%', minHeight: 0 }}>
      <CardContent
        sx={{
          height: '100%',
          minHeight: 0,
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          p: '14px !important',
        }}
      >
        <TileHeader
          icon={<MemoryIcon />}
          title="系统资源"
          marginBottom={0.75}
          right={<StatusBadge state={overallState}>{THRESHOLD_LABELS[overallState]}</StatusBadge>}
        />

        <Box
          display="flex"
          alignItems="center"
          justifyContent="space-between"
          gap={1}
          sx={{ mb: 0.75, color: 'text.secondary', fontSize: '0.6rem', lineHeight: 1.25 }}
        >
          <Typography component="span" noWrap sx={{ fontSize: 'inherit', fontVariantNumeric: 'tabular-nums' }}>
            本地时间 {formatUtc8Time(now)}
          </Typography>
          <Typography component="span" noWrap sx={{ fontSize: 'inherit', whiteSpace: 'nowrap' }}>
            运行 {uptime}
          </Typography>
        </Box>

        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: '7px',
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
            <ResourceHead label="内存" value={`${memoryPercent.toFixed(0)}%`} state={memoryState} />
            <BentoProgress value={memoryPercent} state={memoryState} height={6} />
            {systemStats?.memory && (
              <Typography
                component="div"
                noWrap
                sx={{
                  mt: '3px',
                  fontSize: '0.6rem',
                  lineHeight: 1.25,
                  color: 'text.secondary',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                已用 {formatBytes(systemStats.memory.used_bytes)} / 可用 {formatBytes(systemStats.memory.available_bytes)} / 缓存 {formatBytes(systemStats.memory.cached_bytes)}
              </Typography>
            )}
          </Box>

          {visibleDisks.length > 0 && (
            <Box>
              <Box display="flex" alignItems="center" justifyContent="space-between" sx={{ mb: '4px' }}>
                <Typography component="span" sx={{ fontSize: '0.68rem', fontWeight: 600, color: 'text.primary', lineHeight: 1.2 }}>
                  磁盘
                </Typography>
                {allDisks.length > visibleDisks.length && (
                  <Typography component="span" sx={{ fontSize: '0.58rem', color: 'text.secondary', lineHeight: 1.2 }}>
                    已略过 {allDisks.length - visibleDisks.length} 个临时挂载
                  </Typography>
                )}
              </Box>
              <Box display="flex" flexDirection="column" gap="5px">
                {visibleDisks.map((disk) => (
                  <DiskRow key={`${disk.mount_point}-${disk.fs_type}`} disk={disk} />
                ))}
              </Box>
            </Box>
          )}
        </Box>

        <Box
          display="flex"
          alignItems="center"
          gap="6px"
          sx={{ mt: 'auto', pt: 0.75, flexWrap: 'wrap', flex: '0 0 auto' }}
        >
          <MetaChip>
            <Thermostat sx={{ fontSize: 12, color: tempState === 'ok' ? 'text.secondary' : tempColor }} />
            温度
            <Box
              component="span"
              sx={{
                fontWeight: 550,
                color: mainTemp === null || tempState === 'ok' ? 'text.primary' : tempColor,
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              {mainTemp !== null ? `${mainTemp.toFixed(0)}°C` : '-'}
            </Box>
          </MetaChip>
          <MetaChip>
            <Usb sx={{ fontSize: 12 }} />
            USB
            <Box component="span" sx={{ fontWeight: 550, color: 'text.primary' }}>
              {usbMode?.current_mode_name || 'N/A'}
            </Box>
            {usbMode?.needs_reboot && (
              <Tooltip title="需要重启生效">
                <Info sx={{ fontSize: 12, color: theme.palette.warning.main }} />
              </Tooltip>
            )}
          </MetaChip>
        </Box>
      </CardContent>
    </Card>
  )
}
