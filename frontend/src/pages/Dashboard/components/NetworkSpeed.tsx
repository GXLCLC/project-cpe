/*
 * @Author: 1orz cloudorzi@gmail.com
 * @Date: 2025-12-10 10:17:51
 * @LastEditors: 1orz cloudorzi@gmail.com
 * @LastEditTime: 2025-12-13 12:44:25
 * @FilePath: /udx710-backend/frontend/src/pages/Dashboard/components/NetworkSpeed.tsx
 * @Description: 实时网速：左列显示当前上下行速率，右侧单坐标轴双色面积趋势图（1 分钟窗口）
 *
 * Copyright (c) 2025 by 1orz, All Rights Reserved.
 */
import { Box, Card, CardContent, Typography, Chip, Paper, useTheme, type Theme } from '@mui/material'
import { useMemo, type ReactNode } from 'react'
import { alpha } from '@/utils/theme'
import { Speed, ArrowDownward, ArrowUpward } from '@mui/icons-material'
import { formatBytes, formatSpeed } from '../utils'
import { SPEED_TREND_WINDOW_MS, type InterfaceSpeedHistory } from '../hooks/useDashboardData'
import { useRefreshInterval } from '@/contexts/RefreshContext'
import type { NetworkSpeed as NetworkSpeedModel, SystemStatsResponse } from '@/api/types'

interface NetworkSpeedProps {
  systemStats: SystemStatsResponse | null
  speedHistory: Record<string, InterfaceSpeedHistory>
}

interface SmoothNetworkInterface extends NetworkSpeedModel {
  rxData: number[]
  txData: number[]
}

const TREND_WINDOW_LABEL = '60 秒趋势'
const SPEED_UNITS = ['B/s', 'KB/s', 'MB/s', 'GB/s']

const splitSpeed = (bytesPerSec: number) => {
  const [value, ...unit] = formatSpeed(bytesPerSec).split(' ')
  return { value, unit: unit.join(' ') }
}

const padToLatest = (data: number[], length: number) => (
  data.length >= length
    ? data.slice(data.length - length)
    : [...Array.from({ length: length - data.length }, () => 0), ...data]
)

// 取「整」步长：1 / 2 / 2.5 / 5 / 10 × 10^n
const niceStep = (raw: number) => {
  if (!(raw > 0)) return 1
  const exponent = Math.floor(Math.log10(raw))
  const fraction = raw / 10 ** exponent
  const niceFraction = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10
  return niceFraction * 10 ** exponent
}

interface SpeedAxisTick {
  label: string
  y: number
}

// 纵轴 4 段：0 / 1/3 / 2/3 / 100%，步长 = 最高网速 / 3 向上取整到可读数值
const buildSpeedAxis = (peakBytesPerSec: number) => {
  let unitIndex = 0
  if (peakBytesPerSec > 0) {
    unitIndex = Math.min(
      Math.floor(Math.log(peakBytesPerSec) / Math.log(1024)),
      SPEED_UNITS.length - 1
    )
  }
  const scale = 1024 ** unitIndex
  const peakInUnit = peakBytesPerSec / scale
  const step = niceStep(Math.max(peakInUnit, 3) / 3)
  const maxInUnit = step * 3
  const ticks: SpeedAxisTick[] = [0, 1, 2, 3].map((index) => ({
    label: `${Number((step * index).toFixed(2))} ${SPEED_UNITS[unitIndex]}`,
    y: 100 - index * (100 / 3),
  }))

  return { maxBytesPerSec: maxInUnit * scale, ticks }
}

const X_AXIS_LABELS = [
  { x: 0, label: '-60s', align: 'left' as const },
  { x: 25, label: '-45s', align: 'center' as const },
  { x: 50, label: '-30s', align: 'center' as const },
  { x: 75, label: '-15s', align: 'center' as const },
  { x: 100, label: '现在', align: 'right' as const },
]

const X_GRID_LINES = [25, 50, 75]

const Y_AXIS_WIDTH = 72

const clampChartY = (value: number) => Math.min(100, Math.max(0, value))

// Catmull-Rom 样条转三次贝塞尔：输出平滑曲线，控制点纵坐标限幅避免越过 0/上限
const buildSmoothLine = (points: Array<{ x: number; y: number }>) => {
  if (points.length === 0) return ''
  const first = points[0]
  if (points.length === 1) return `M${first.x.toFixed(2)},${first.y.toFixed(2)}`

  const tension = 1 / 6
  let path = `M${first.x.toFixed(2)},${first.y.toFixed(2)}`

  for (let index = 0; index < points.length - 1; index += 1) {
    const p0 = points[Math.max(index - 1, 0)]
    const p1 = points[index]
    const p2 = points[index + 1]
    const p3 = points[Math.min(index + 2, points.length - 1)]
    const c1x = p1.x + (p2.x - p0.x) * tension
    const c1y = clampChartY(p1.y + (p2.y - p0.y) * tension)
    const c2x = p2.x - (p3.x - p1.x) * tension
    const c2y = clampChartY(p2.y - (p3.y - p1.y) * tension)
    path += ` C${c1x.toFixed(2)},${c1y.toFixed(2)} ${c2x.toFixed(2)},${c2y.toFixed(2)} ${p2.x.toFixed(2)},${p2.y.toFixed(2)}`
  }

  return path
}

function DualSpeedChart({
  rxData,
  txData,
  windowPoints,
  downloadColor,
  uploadColor,
  gridColor,
}: {
  rxData: number[]
  txData: number[]
  windowPoints: number
  downloadColor: string
  uploadColor: string
  gridColor: string
}) {
  const model = useMemo(() => {
    const rawLength = Math.max(rxData.length, txData.length)

    if (rawLength < 2) return null

    const slots = Math.max(2, windowPoints)
    const rx = padToLatest(rxData, rawLength).slice(-slots)
    const tx = padToLatest(txData, rawLength).slice(-slots)
    const length = Math.max(rx.length, tx.length)
    const peak = Math.max(...rx, ...tx, 0)
    const axis = buildSpeedAxis(peak)
    const maxValue = axis.maxBytesPerSec
    // 固定 60 秒时间窗：最右为现在，最左为 -60s；数据不足时从右侧逐步延伸
    const toX = (index: number) => (
      100 - ((length - 1 - index) / (slots - 1)) * 100
    )
    const toY = (value: number) => 100 - (Math.max(value, 0) / maxValue) * 100

    const buildPoints = (data: number[]) => (
      data.map((value, index) => ({ x: toX(index), y: toY(value) }))
    )
    const buildArea = (data: number[]) => {
      const points = buildPoints(data)
      const first = points[0]
      const last = points[points.length - 1]
      return `${buildSmoothLine(points)} L${last.x.toFixed(2)},100 L${first.x.toFixed(2)},100 Z`
    }

    return {
      rxLine: buildSmoothLine(buildPoints(rx)),
      rxArea: buildArea(rx),
      txLine: buildSmoothLine(buildPoints(tx)),
      txArea: buildArea(tx),
      ticks: axis.ticks,
    }
  }, [rxData, txData, windowPoints])

  if (!model) {
    return (
      <Box sx={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Typography variant="caption" color="text.disabled">等待趋势数据</Typography>
      </Box>
    )
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', minHeight: 0 }}>
      <Box sx={{ flex: 1, minHeight: 0, display: 'flex' }}>
        {/* 纵轴（Y 轴）：5 段网速刻度，位于每条水平网格线左侧 */}
        <Box sx={{ position: 'relative', flex: `0 0 ${Y_AXIS_WIDTH}px`, width: Y_AXIS_WIDTH }}>
          {model.ticks.map((tick) => (
            <Typography
              key={tick.y}
              variant="caption"
              color="text.secondary"
              sx={{
                position: 'absolute',
                right: 6,
                top: `${tick.y}%`,
                transform: 'translateY(-50%)',
                fontSize: '0.68rem',
                fontWeight: 600,
                lineHeight: 1,
                whiteSpace: 'nowrap',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              {tick.label}
            </Typography>
          ))}
        </Box>
        {/* 绘图区：横轴为时间，纵轴为网速 */}
        <Box
          sx={{
            position: 'relative',
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            borderRadius: 1,
            overflow: 'hidden',
            bgcolor: alpha(downloadColor, 0.035),
          }}
        >
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            style={{ display: 'block', width: '100%', height: '100%' }}
          >
            {model.ticks.map((tick) => (
              <line
                key={tick.y}
                x1="0"
                x2="100"
                y1={tick.y}
                y2={tick.y}
                stroke={gridColor}
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
                strokeDasharray={tick.y === 100 ? undefined : '3 4'}
              />
            ))}
            {X_GRID_LINES.map((x) => (
              <line
                key={x}
                x1={x}
                x2={x}
                y1="0"
                y2="100"
                stroke={gridColor}
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
                strokeDasharray="3 4"
              />
            ))}
            <path d={model.txArea} fill={alpha(uploadColor, 0.16)} stroke="none" />
            <path
              d={model.txLine}
              fill="none"
              stroke={uploadColor}
              strokeWidth="1.7"
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
            <path d={model.rxArea} fill={alpha(downloadColor, 0.24)} stroke="none" />
            <path
              d={model.rxLine}
              fill="none"
              stroke={downloadColor}
              strokeWidth="1.7"
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        </Box>
      </Box>
      {/* 横轴（X 轴）：时间刻度 */}
      <Box
        sx={{
          position: 'relative',
          ml: `${Y_AXIS_WIDTH}px`,
          mt: 0.25,
          flex: '0 0 14px',
          height: 14,
        }}
      >
        {X_AXIS_LABELS.map((item) => (
          <Typography
            key={item.label}
            variant="caption"
            color="text.secondary"
            sx={{
              position: 'absolute',
              left: `${item.x}%`,
              transform: item.align === 'center'
                ? 'translateX(-50%)'
                : item.align === 'right'
                  ? 'translateX(-100%)'
                  : 'none',
              fontSize: '0.68rem',
              fontWeight: 600,
              lineHeight: 1,
              whiteSpace: 'nowrap',
            }}
          >
            {item.label}
          </Typography>
        ))}
      </Box>
    </Box>
  )
}

function SpeedStat({
  label,
  icon,
  color,
  bytesPerSec,
}: {
  label: string
  icon: ReactNode
  color: string
  bytesPerSec: number
}) {
  const speed = splitSpeed(bytesPerSec)

  return (
    // 单行布局：图标 + 名称 + 速率数值 + 单位（数值在名称右侧）
    <Box display="flex" alignItems="center" gap={0.5} sx={{ minWidth: 0, whiteSpace: 'nowrap' }}>
      <Box
        sx={{
          width: 16,
          height: 16,
          borderRadius: '50%',
          display: 'grid',
          placeItems: 'center',
          color,
          bgcolor: alpha(color, 0.14),
          flex: '0 0 auto',
          '& .MuiSvgIcon-root': { fontSize: 11 },
        }}
      >
        {icon}
      </Box>
      <Typography
        variant="caption"
        color="text.secondary"
        sx={{ fontSize: '0.68rem', lineHeight: 1, flexShrink: 0 }}
      >
        {label}
      </Typography>
      <Typography
        variant="body2"
        sx={{
          color,
          fontWeight: 700,
          fontSize: '0.92rem',
          lineHeight: 1,
          fontVariantNumeric: 'tabular-nums',
          whiteSpace: 'nowrap',
        }}
      >
        {speed.value}
      </Typography>
      <Typography
        variant="caption"
        color="text.secondary"
        sx={{ fontSize: '0.64rem', fontWeight: 600, whiteSpace: 'nowrap', lineHeight: 1 }}
      >
        {speed.unit}
      </Typography>
    </Box>
  )
}

export function NetworkSpeed({ systemStats, speedHistory }: NetworkSpeedProps) {
  const theme = useTheme<Theme>()
  const { refreshInterval } = useRefreshInterval()
  const speedWindowPoints = Math.max(
    2,
    Math.round(SPEED_TREND_WINDOW_MS / (refreshInterval > 0 ? refreshInterval : 1000))
  )
  const downloadColor = (theme.palette.success as { main: string }).main
  const uploadColor = (theme.palette.primary as { main: string }).main
  const paperColor = (theme.palette.background as { paper: string }).paper
  const subtleBorderColor = theme.palette.mode === 'dark'
    ? alpha(theme.palette.common.white, 0.12)
    : alpha(theme.palette.common.black, 0.08)
  const chartGridColor = alpha(theme.palette.divider, theme.palette.mode === 'dark' ? 0.34 : 0.28)

  const displayInterfaces = useMemo<SmoothNetworkInterface[]>(() => {
    const list = systemStats?.network_speed?.interfaces.map((iface) => {
      const history = speedHistory[iface.interface]
      return {
        ...iface,
        rxData: history?.rx?.length ? history.rx : [iface.rx_bytes_per_sec],
        txData: history?.tx?.length ? history.tx : [iface.tx_bytes_per_sec],
      }
    }) ?? []

    // 交互展示顺序：sipa_eth0 在上、usb0 在下
    const usbIndex = list.findIndex((item) => item.interface === 'usb0')
    const sipaIndex = list.findIndex((item) => item.interface === 'sipa_eth0')
    if (usbIndex >= 0 && sipaIndex >= 0) {
      const usbItem = list[usbIndex]
      list[usbIndex] = list[sipaIndex]
      list[sipaIndex] = usbItem
    }

    return list
  }, [systemStats, speedHistory])

  return (
    <Card sx={{ height: '100%', minHeight: 0, overflow: 'hidden' }}>
      <CardContent
        sx={{
          height: '100%',
          minHeight: 0,
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          p: 1.5,
          '&:last-child': { pb: 1.5 },
        }}
      >
        <Box display="flex" alignItems="center" gap={0.8} mb={1} sx={{ flex: '0 0 auto', minWidth: 0 }}>
          <Speed color="primary" sx={{ fontSize: 22 }} />
          <Typography variant="subtitle2" color="text.secondary" sx={{ lineHeight: 1.2 }}>
            实时网速
          </Typography>
          <Box display="flex" alignItems="center" gap={1} sx={{ ml: 'auto', minWidth: 0 }}>
            <Box display="flex" alignItems="center" gap={0.4}>
              <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: downloadColor }} />
              <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.68rem' }}>下载</Typography>
            </Box>
            <Box display="flex" alignItems="center" gap={0.4}>
              <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: uploadColor }} />
              <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.68rem' }}>上传</Typography>
            </Box>
            <Typography variant="caption" color="text.disabled" sx={{ whiteSpace: 'nowrap', lineHeight: 1.1 }}>
              {TREND_WINDOW_LABEL}
            </Typography>
          </Box>
        </Box>
        {displayInterfaces.length > 0 ? (
          <Box
            sx={{
              flex: 1,
              minHeight: 0,
              display: 'flex',
              flexDirection: 'column',
              gap: 1,
              overflow: 'hidden',
            }}
          >
            {displayInterfaces.map((iface) => (
              <Paper
                key={iface.interface}
                variant="outlined"
                sx={{
                  p: 1,
                  flex: 1,
                  minHeight: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  overflow: 'hidden',
                  borderColor: subtleBorderColor,
                  background: `
                    linear-gradient(135deg, ${alpha(downloadColor, theme.palette.mode === 'dark' ? 0.07 : 0.04)}, transparent 42%),
                    linear-gradient(315deg, ${alpha(uploadColor, theme.palette.mode === 'dark' ? 0.06 : 0.035)}, transparent 38%),
                    ${alpha(paperColor, 0.72)}
                  `,
                }}
              >
                <Box
                  display="flex"
                  alignItems="center"
                  justifyContent="space-between"
                  gap={1}
                  mb={0.5}
                  sx={{ flex: '0 0 auto', minWidth: 0 }}
                >
                  <Chip
                    label={iface.interface}
                    size="small"
                    variant="outlined"
                    sx={{
                      fontWeight: 700,
                      height: 20,
                      fontSize: '0.68rem',
                      flexShrink: 0,
                      borderColor: alpha(uploadColor, 0.35),
                      bgcolor: alpha(uploadColor, theme.palette.mode === 'dark' ? 0.12 : 0.06),
                    }}
                  />
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    noWrap
                    sx={{
                      ml: 'auto',
                      minWidth: 0,
                      fontSize: '0.68rem',
                      textAlign: 'right',
                      fontVariantNumeric: 'tabular-nums',
                      lineHeight: 1.1,
                    }}
                  >
                    总流量: ↓ {formatBytes(iface.total_rx_bytes)} / ↑ {formatBytes(iface.total_tx_bytes)}
                  </Typography>
                </Box>
                <Box sx={{ flex: 1, minHeight: 0, minWidth: 0, display: 'flex', alignItems: 'stretch', gap: 0.75 }}>
                  {/* 接口名下方：上传在上、下载在下；列宽收紧，右侧趋势图（含横轴）左移 */}
                  <Box
                    sx={{
                      flex: '0 0 112px',
                      minWidth: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'center',
                      gap: 0.75,
                    }}
                  >
                    <SpeedStat
                      label="上传"
                      icon={<ArrowUpward />}
                      color={uploadColor}
                      bytesPerSec={iface.tx_bytes_per_sec}
                    />
                    <SpeedStat
                      label="下载"
                      icon={<ArrowDownward />}
                      color={downloadColor}
                      bytesPerSec={iface.rx_bytes_per_sec}
                    />
                  </Box>
                  {/* 趋势图整体右移，为左侧速率让出空间 */}
                  <Box sx={{ flex: 1, minWidth: 0, minHeight: 0 }}>
                    <DualSpeedChart
                      rxData={iface.rxData}
                      txData={iface.txData}
                      windowPoints={speedWindowPoints}
                      downloadColor={downloadColor}
                      uploadColor={uploadColor}
                      gridColor={chartGridColor}
                    />
                  </Box>
                </Box>
              </Paper>
            ))}
          </Box>
        ) : (
          <Box sx={{ flex: 1, minHeight: 0, display: 'flex', alignItems: 'center' }}>
            <Typography variant="body2" color="text.secondary">暂无数据</Typography>
          </Box>
        )}
      </CardContent>
    </Card>
  )
}
