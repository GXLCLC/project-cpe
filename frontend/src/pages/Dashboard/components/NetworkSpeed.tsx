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
import { Box, Card, CardContent, Typography, Chip, Paper, useTheme, useMediaQuery, type Theme } from '@mui/material'
import { useMemo, type ReactNode } from 'react'
import { alpha } from '@/utils/theme'
import { Speed, ArrowDownward, ArrowUpward } from '@mui/icons-material'
import { formatBytes } from '../utils'
import { buildSpeedAxis, type SpeedAxis } from '../speedAxis'
import { TileIcon } from './bento'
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
// 低于 1 KB/s 的瞬时速率：仅在交给趋势图绘制时按 0 处理
const INSTANT_SPEED_THRESHOLD_BPS = 1024

const formatCompactNumber = (value: number, decimals = 1) => String(Number(value.toFixed(decimals)))

// 展示用速率：最低单位为 KB/s
const splitSpeed = (bytesPerSec: number) => {
  const normalized = Math.max(bytesPerSec, 0)
  if (normalized >= 1024 ** 3) {
    return { value: formatCompactNumber(normalized / 1024 ** 3), unit: 'GB/s' }
  }
  if (normalized >= 1024 ** 2) {
    return { value: formatCompactNumber(normalized / 1024 ** 2), unit: 'MB/s' }
  }
  const speedInKb = normalized / 1024
  return {
    value: speedInKb === 0 ? '0' : formatCompactNumber(speedInKb, speedInKb < 10 ? 2 : 1),
    unit: 'KB/s',
  }
}

const padToLatest = (data: number[], length: number) => (
  data.length >= length
    ? data.slice(data.length - length)
    : [...Array.from({ length: length - data.length }, () => 0), ...data]
)

// 解析接口 60 秒窗口趋势数据：低于阈值按 0、左侧补 0 到窗口点数
// 同一卡片内所有接口共享同一 Y 轴量程（由全局峰值计算）
const prepareSpeedSeries = (rxData: number[], txData: number[], windowPoints: number) => {
  const rawLength = Math.max(rxData.length, txData.length)
  if (rawLength < 2) return null
  const slots = Math.max(2, windowPoints)
  const filterInstantSpeeds = (data: number[]) => (
    data.map((value) => (value < INSTANT_SPEED_THRESHOLD_BPS ? 0 : value))
  )
  const rx = filterInstantSpeeds(padToLatest(rxData, rawLength).slice(-slots))
  const tx = filterInstantSpeeds(padToLatest(txData, rawLength).slice(-slots))
  return { rx, tx, length: Math.max(rx.length, tx.length), slots }
}

const X_AXIS_LABELS = [
  { x: 0, label: '-60s', align: 'left' as const },
  { x: 25, label: '-45s', align: 'center' as const },
  { x: 50, label: '-30s', align: 'center' as const },
  { x: 75, label: '-15s', align: 'center' as const },
  { x: 100, label: '现在', align: 'right' as const },
]

const X_GRID_LINES = [25, 50, 75]

const Y_AXIS_WIDTH = 52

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
  axis,
  downloadColor,
  uploadColor,
  gridColor,
  compact = false,
}: {
  rxData: number[]
  txData: number[]
  windowPoints: number
  axis: SpeedAxis
  downloadColor: string
  uploadColor: string
  gridColor: string
  compact?: boolean
}) {
  const model = useMemo(() => {
    const series = prepareSpeedSeries(rxData, txData, windowPoints)
    if (!series) return null
    const { rx, tx, length, slots } = series
    const maxValue = Math.max(axis.maxBytesPerSec, 1)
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
  }, [rxData, txData, windowPoints, axis])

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
                right: 4,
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
            {/* 先铺面积，再画网格虚线，避免网格被面积填充遮挡 */}
            <path d={model.txArea} fill={alpha(uploadColor, 0.16)} stroke="none" />
            <path d={model.rxArea} fill={alpha(downloadColor, 0.24)} stroke="none" />
            {/* 横向虚线：Y 轴 4 档网速刻度 */}
            {model.ticks.map((tick) => (
              <line
                key={`y-${tick.y}`}
                x1="0"
                x2="100"
                y1={tick.y}
                y2={tick.y}
                stroke={gridColor}
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
                strokeDasharray={tick.y === 0 || tick.y === 100 ? undefined : '4 4'}
              />
            ))}
            {/* 纵向虚线：对应 X 轴时间刻度 -45s / -30s / -15s */}
            {X_GRID_LINES.map((x) => (
              <line
                key={`x-${x}`}
                x1={x}
                x2={x}
                y1="0"
                y2="100"
                stroke={gridColor}
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
                strokeDasharray="4 4"
              />
            ))}
            {/* 时间轴起止边界（-60s / 现在） */}
            {[0, 100].map((x) => (
              <line
                key={`x-boundary-${x}`}
                x1={x}
                x2={x}
                y1="0"
                y2="100"
                stroke={gridColor}
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {/* 走势曲线 */}
            <path
              d={model.txLine}
              fill="none"
              stroke={uploadColor}
              strokeWidth="1.7"
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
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
        {(compact ? X_AXIS_LABELS.filter((item) => item.x === 0 || item.x === 50 || item.x === 100) : X_AXIS_LABELS).map((item) => (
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
          width: 20,
          height: 20,
          borderRadius: '50%',
          display: 'grid',
          placeItems: 'center',
          color,
          bgcolor: alpha(color, 0.14),
          flex: '0 0 auto',
          '& .MuiSvgIcon-root': { fontSize: 13 },
        }}
      >
        {icon}
      </Box>
      <Typography
        variant="caption"
        color="text.secondary"
        sx={{ fontSize: '0.74rem', lineHeight: 1, flexShrink: 0 }}
      >
        {label}
      </Typography>
      <Typography
        variant="body2"
        sx={{
          color,
          fontWeight: 700,
          fontSize: '1.04rem',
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
        sx={{ fontSize: '0.62rem', fontWeight: 600, whiteSpace: 'nowrap', lineHeight: 1 }}
      >
        {speed.unit}
      </Typography>
    </Box>
  )
}

export function NetworkSpeed({ systemStats, speedHistory }: NetworkSpeedProps) {
  const theme = useTheme<Theme>()
  const isNarrow = useMediaQuery(theme.breakpoints.down('sm'))
  const { refreshInterval } = useRefreshInterval()
  const speedWindowPoints = Math.max(
    2,
    Math.round(SPEED_TREND_WINDOW_MS / (refreshInterval > 0 ? refreshInterval : 1000))
  )
  const downloadColor = (theme.palette.success as { main: string }).main
  const uploadColor = (theme.palette.primary as { main: string }).main
  const subtleBorderColor = theme.palette.mode === 'dark'
    ? alpha(theme.palette.common.white, 0.12)
    : alpha(theme.palette.common.black, 0.08)
  // 网格线：使用前景/背景反色而非 divider，确保亮暗主题下横向与纵向虚线都清晰可见
  const chartGridColor = theme.palette.mode === 'dark'
    ? alpha('#FFFFFF', 0.16)
    : alpha('#09090B', 0.14)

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

  // 同卡片统一量程：取所有接口（sipa_eth0 / usb0）60 秒窗口内的全局峰值计算共享 Y 轴
  const sharedSpeedAxis = useMemo(() => {
    let peak = 0
    displayInterfaces.forEach((iface) => {
      const series = prepareSpeedSeries(iface.rxData, iface.txData, speedWindowPoints)
      if (!series) return
      for (const value of series.rx) peak = Math.max(peak, value)
      for (const value of series.tx) peak = Math.max(peak, value)
    })
    return buildSpeedAxis(peak)
  }, [displayInterfaces, speedWindowPoints])

  // 累计流量：由网速组件标题右侧展示（原 Hero 三栏指标已移除）
  const speedInterfaces = systemStats?.network_speed?.interfaces ?? []
  const totalRx = speedInterfaces.reduce((sum, item) => sum + item.total_rx_bytes, 0)
  const totalTx = speedInterfaces.reduce((sum, item) => sum + item.total_tx_bytes, 0)
  const totalTraffic = totalRx + totalTx

  return (
    <Card sx={{ height: '100%', minHeight: 0, overflow: 'hidden' }}>
      <CardContent
        sx={{
          height: '100%',
          minHeight: 0,
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          p: '16px !important',
        }}
      >
        <Box display="flex" alignItems="center" justifyContent="space-between" gap={1} mb={1} sx={{ flex: '0 0 auto', minWidth: 0 }}>
          <Box display="inline-flex" alignItems="center" gap={1} sx={{ minWidth: 0 }}>
            <TileIcon><Speed /></TileIcon>
            <Typography
              component="div"
              sx={{ fontSize: '0.9rem', fontWeight: 650, letterSpacing: '-0.015em', color: 'text.primary', whiteSpace: 'nowrap', lineHeight: 1.2 }}
            >
              实时网速
            </Typography>
            {/* 累计流量：紧邻「实时网速」右侧，细分隔线区分 */}
            <Box
              component="span"
              sx={{
                display: { xs: 'none', sm: 'inline-flex' },
                alignItems: 'baseline',
                gap: '5px',
                ml: '2px',
                pl: '10px',
                borderLeft: '1px solid',
                borderColor: 'divider',
                minWidth: 0,
                whiteSpace: 'nowrap',
                lineHeight: 1,
              }}
            >
              <Typography component="span" sx={{ fontSize: '0.68rem', color: 'text.secondary', lineHeight: 1 }}>
                累计流量
              </Typography>
              <Typography
                component="span"
                sx={{
                  fontSize: '0.84rem',
                  fontWeight: 650,
                  letterSpacing: '-0.01em',
                  color: 'text.primary',
                  fontVariantNumeric: 'tabular-nums',
                  lineHeight: 1,
                }}
              >
                {totalTraffic > 0 ? formatBytes(totalTraffic) : '-'}
              </Typography>
              <Typography
                component="span"
                sx={{
                  display: { xs: 'none', lg: 'inline' },
                  '@media (max-width: 1360px)': { display: 'none' },
                  fontSize: '0.64rem',
                  color: 'text.secondary',
                  fontVariantNumeric: 'tabular-nums',
                  lineHeight: 1,
                  whiteSpace: 'nowrap',
                }}
              >
                ↓ {formatBytes(totalRx)} / ↑ {formatBytes(totalTx)}
              </Typography>
            </Box>
          </Box>
          <Box display="flex" alignItems="center" gap={1} sx={{ minWidth: 0, flex: '0 0 auto', whiteSpace: 'nowrap' }}>
            <Box display="flex" alignItems="center" gap={0.4}>
              <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: downloadColor }} />
              <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.68rem', whiteSpace: 'nowrap' }}>下载</Typography>
            </Box>
            <Box display="flex" alignItems="center" gap={0.4}>
              <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: uploadColor }} />
              <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.68rem', whiteSpace: 'nowrap' }}>上传</Typography>
            </Box>
            <Box
              component="span"
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                height: 24,
                px: '10px',
                borderRadius: '999px',
                border: '1px solid',
                borderColor: 'divider',
                bgcolor: theme.palette.mode === 'dark' ? 'rgba(255,255,255,0.035)' : '#FAFAFA',
                fontSize: '0.66rem',
                color: 'text.secondary',
                whiteSpace: 'nowrap',
              }}
            >
              {TREND_WINDOW_LABEL}
            </Box>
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
                  p: '10px 12px',
                  flex: 1,
                  minHeight: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  overflow: 'hidden',
                  borderRadius: '10px',
                  borderColor: subtleBorderColor,
                  bgcolor: theme.palette.mode === 'dark' ? 'rgba(255,255,255,0.025)' : '#FAFAFA',
                  backgroundImage: 'none',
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
                      height: 22,
                      fontSize: '0.68rem',
                      flexShrink: 0,
                      borderRadius: '999px',
                      borderColor: 'divider',
                      bgcolor: theme.palette.background.paper,
                      color: 'text.primary',
                      fontFamily: '"Geist Mono", "Cascadia Mono", Consolas, monospace',
                    }}
                  />
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    noWrap
                    sx={{
                      ml: 'auto',
                      minWidth: 0,
                      fontSize: '0.7rem',
                      textAlign: 'right',
                      fontVariantNumeric: 'tabular-nums',
                      lineHeight: 1.1,
                    }}
                  >
                    总流量: ↓ {formatBytes(iface.total_rx_bytes)} / ↑ {formatBytes(iface.total_tx_bytes)}
                  </Typography>
                </Box>
                <Box sx={{ flex: 1, minHeight: 0, minWidth: 0, display: 'flex', alignItems: 'stretch', gap: 0.75 }}>
                  {/* 接口名下方：上传在上、下载在下；左列收紧、Y 轴变窄，趋势图向左扩展并保留小间距 */}
                  <Box
                    sx={{
                      flex: '0 0 118px',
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
                  {/* 趋势图：与速率数值保留少量间距，绘图区随卡片宽度向右延伸 */}
                  <Box sx={{ flex: 1, minWidth: 0, minHeight: 0 }}>
                    <DualSpeedChart
                      rxData={iface.rxData}
                      txData={iface.txData}
                      windowPoints={speedWindowPoints}
                      axis={sharedSpeedAxis}
                      compact={isNarrow}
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
