import { Box, Card, CardContent, Typography, useTheme } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { useEffect, useState } from 'react'
import { Memory as MemoryIcon, SimCard, Thermostat } from '@mui/icons-material'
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
import type { DiskInfo, SimInfo, SystemStatsResponse } from '@/api/types'

interface SystemResourcesProps {
  systemStats: SystemStatsResponse | null
  simInfo?: SimInfo | null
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

function SimMiniField({ label, value }: { label: string; value: string }) {
  return (
    <Box
      component="span"
      sx={{
        display: 'inline-flex',
        alignItems: 'baseline',
        gap: '4px',
        whiteSpace: 'nowrap',
        lineHeight: 1.15,
        minWidth: 0,
      }}
    >
      <Box component="em" sx={{ fontStyle: 'normal', fontSize: '0.55rem', color: 'text.secondary' }}>
        {label}
      </Box>
      <Box
        component="b"
        sx={{
          fontSize: '0.64rem',
          fontWeight: 600,
          color: 'text.primary',
          fontVariantNumeric: 'tabular-nums',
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
        sx={{ mb: '2px', minWidth: 0 }}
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

  const cpuLoad = systemStats?.cpu_load
  const uptime = systemStats?.uptime?.uptime_formatted || '-'
  const simPresent = Boolean(simInfo?.present)
  const phoneText = maskPhone(simInfo?.phone_numbers?.[0] || '')
  const iccidText = maskTail(simInfo?.iccid || '', 4, 4)
  const mccMncText = `${simInfo?.mcc || '-'} / ${simInfo?.mnc || '-'}`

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
          sx={{ mb: 0.5, color: 'text.secondary', fontSize: '0.6rem', lineHeight: 1.25 }}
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
            gap: '5px',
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
                  mt: '2px',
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
              <Box display="flex" alignItems="center" justifyContent="space-between" sx={{ mb: '3px' }}>
                <Typography component="span" sx={{ fontSize: '0.68rem', fontWeight: 600, color: 'text.primary', lineHeight: 1.2 }}>
                  磁盘
                </Typography>
                {allDisks.length > visibleDisks.length && (
                  <Typography component="span" sx={{ fontSize: '0.58rem', color: 'text.secondary', lineHeight: 1.2 }}>
                    已略过 {allDisks.length - visibleDisks.length} 个临时挂载
                  </Typography>
                )}
              </Box>
              <Box display="flex" flexDirection="column" gap="3px">
                {visibleDisks.map((disk) => (
                  <DiskRow key={`${disk.mount_point}-${disk.fs_type}`} disk={disk} />
                ))}
              </Box>
            </Box>
          )}
        </Box>

        <Box sx={{ mt: 'auto', pt: 0.75, flex: '0 0 auto', minWidth: 0 }}>
          {/* 第一行：SIM 卡信息标题与插入状态 + 右侧温度胶囊 */}
          <Box display="flex" alignItems="center" gap="5px" sx={{ minWidth: 0 }}>
            <SimCard sx={{ fontSize: 12, color: 'text.secondary', flex: '0 0 auto' }} />
            <Typography
              component="span"
              sx={{ fontSize: '0.58rem', fontWeight: 600, color: 'text.secondary', lineHeight: 1, whiteSpace: 'nowrap' }}
            >
              SIM 卡信息
            </Typography>
            <Box
              component="span"
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                height: 17,
                px: '6px',
                borderRadius: '999px',
                border: '1px solid',
                borderColor: simPresent ? alpha('#16A34A', 0.34) : alpha('#DC2626', 0.3),
                bgcolor: simPresent
                  ? alpha(isDark ? '#4ADE80' : '#16A34A', 0.08)
                  : alpha('#DC2626', 0.08),
                color: simPresent ? (isDark ? '#4ADE80' : '#16A34A') : (isDark ? '#F87171' : '#DC2626'),
                fontSize: '0.52rem',
                fontWeight: 600,
                lineHeight: 1,
                whiteSpace: 'nowrap',
                flex: '0 0 auto',
              }}
            >
              <Box
                component="span"
                sx={{ width: 4, height: 4, borderRadius: '50%', bgcolor: 'currentColor', flex: '0 0 auto' }}
              />
              {simPresent ? '已插入' : '未插入'}
            </Box>
            <Box sx={{ ml: 'auto', flex: '0 0 auto' }}>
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
            </Box>
          </Box>

          {/* SIM 卡信息内容（原位于联通 Hero，USB 胶囊已移除） */}
          <Box
            display="flex"
            alignItems="center"
            gap="10px"
            sx={{ mt: '3px', minWidth: 0, flexWrap: 'wrap', rowGap: '2px' }}
          >
            <SimMiniField label="手机号码" value={phoneText} />
            <SimMiniField label="MCC / MNC" value={mccMncText} />
          </Box>
          <Box sx={{ mt: '2px', minWidth: 0 }}>
            <SimMiniField label="ICCID" value={iccidText} />
          </Box>
        </Box>
      </CardContent>
    </Card>
  )
}
