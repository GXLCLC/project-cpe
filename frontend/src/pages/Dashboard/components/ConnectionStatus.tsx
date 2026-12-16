import { Box, Card, CardContent, Typography, useTheme } from '@mui/material'
import { Security } from '@mui/icons-material'
import { TileHeader, StatusBadge } from './bento'
import type { ConnectivityCheckResponse, QosInfo } from '@/api/types'
import type { ConnectivityLatencyHistory } from '../hooks/useDashboardData'

interface ConnectionStatusProps {
  qosInfo: QosInfo | null
  connectivity: ConnectivityCheckResponse | null
  latencyHistory: ConnectivityLatencyHistory
}

type LatencyQualityKey = 'excellent' | 'good' | 'fair' | 'poor' | 'bad'

interface LatencyQualityStyle {
  label: string
  light: string
  dark: string
  severity: number
}

// 延迟状态阈值：优秀 <25ms；良好 25–60ms；一般 60–100ms；较差 100–150ms；很差 >150ms
const LATENCY_QUALITY: Record<LatencyQualityKey, LatencyQualityStyle> = {
  excellent: { label: '优秀', light: '#15803D', dark: '#4ADE80', severity: 0 },
  good: { label: '良好', light: '#16A34A', dark: '#22C55E', severity: 1 },
  fair: { label: '一般', light: '#D97706', dark: '#FBBF24', severity: 2 },
  poor: { label: '较差', light: '#EA580C', dark: '#FB923C', severity: 3 },
  bad: { label: '很差', light: '#DC2626', dark: '#F87171', severity: 4 },
}

const getLatencyQuality = (latency?: number): LatencyQualityKey | null => {
  if (typeof latency !== 'number' || !Number.isFinite(latency)) return null
  if (latency < 25) return 'excellent'
  if (latency < 60) return 'good'
  if (latency < 100) return 'fair'
  if (latency <= 150) return 'poor'
  return 'bad'
}

const getQualityColor = (quality: LatencyQualityKey, mode: 'light' | 'dark') => (
  mode === 'dark' ? LATENCY_QUALITY[quality].dark : LATENCY_QUALITY[quality].light
)

const formatLatency = (value?: number) => (
  typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(0)}ms` : '-'
)

const getAverageLatency = (values: number[]) => (
  values.length > 0
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : undefined
)

const getLatencyAxis = (history: number[], latency?: number) => {
  const values = [
    ...history,
    ...(typeof latency === 'number' && Number.isFinite(latency) ? [latency] : []),
  ]
  const center = getAverageLatency(values) ?? 0
  const maxDeviation = values.reduce((max, value) => Math.max(max, Math.abs(value - center)), 0)
  const range = Math.max(maxDeviation * 1.45, center * 0.12, 8)
  return {
    min: Math.max(0, center - range),
    max: center + range,
  }
}

const clampY = (value: number) => Math.min(21, Math.max(3, value))

const buildSmoothPath = (points: Array<{ x: number; y: number }>) => {
  if (points.length === 0) return ''
  if (points.length === 1) {
    return `M${points[0].x.toFixed(2)},${points[0].y.toFixed(2)}`
  }
  const tension = 1 / 6
  let path = `M${points[0].x.toFixed(2)},${points[0].y.toFixed(2)}`
  for (let index = 0; index < points.length - 1; index += 1) {
    const p0 = points[Math.max(index - 1, 0)]
    const p1 = points[index]
    const p2 = points[index + 1]
    const p3 = points[Math.min(index + 2, points.length - 1)]
    const c1x = p1.x + (p2.x - p0.x) * tension
    const c1y = clampY(p1.y + (p2.y - p0.y) * tension)
    const c2x = p2.x - (p3.x - p1.x) * tension
    const c2y = clampY(p2.y - (p3.y - p1.y) * tension)
    path += ` C${c1x.toFixed(2)},${c1y.toFixed(2)} ${c2x.toFixed(2)},${c2y.toFixed(2)} ${p2.x.toFixed(2)},${p2.y.toFixed(2)}`
  }
  return path
}

function LatencySpark({
  history,
  latency,
  color,
}: {
  history: number[]
  latency?: number
  color: string
}) {
  const theme = useTheme()
  const values = history.length > 0
    ? history.slice(-30)
    : (typeof latency === 'number' && Number.isFinite(latency) ? [latency] : [])

  if (values.length === 0) {
    return <Box sx={{ height: 22, minWidth: 0 }} />
  }

  const axis = getLatencyAxis(values)
  const span = Math.max(axis.max - axis.min, 1)
  const count = Math.max(values.length, 2)
  const points = values.map((value, index) => ({
    x: values.length === 1 ? 100 : (index / (count - 1)) * 100,
    // viewBox 高度为 24：上下各留 3px，避免曲线超出自身 22px 高度覆盖下一行
    y: Math.min(21, Math.max(3, 21 - ((value - axis.min) / span) * 18)),
  }))
  const line = buildSmoothPath(points)
  const first = points[0]
  const last = points[points.length - 1]
  const area = `${line} L${last.x.toFixed(2)},24 L${first.x.toFixed(2)},24 Z`

  return (
    <Box component="svg" viewBox="0 0 100 24" preserveAspectRatio="none" sx={{ width: '100%', height: 22, display: 'block', overflow: 'hidden' }}>
      <path d={area} fill={color} opacity={theme.palette.mode === 'dark' ? 0.14 : 0.1} />
      <path
        d={line}
        fill="none"
        stroke={color}
        strokeWidth="1.6"
        vectorEffect="non-scaling-stroke"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Box>
  )
}

function LatencyRow({
  label,
  latency,
  history,
  success,
  lineColor,
  quality,
}: {
  label: string
  latency?: number
  history: number[]
  success?: boolean
  lineColor: string
  quality: LatencyQualityKey | null
}) {
  const theme = useTheme()
  const avgLatency = getAverageLatency(history)
  const failed = success === false
  const mutedColor = theme.palette.text.secondary
  const primaryColor = theme.palette.text.primary
  const valueColor = failed
    ? theme.palette.error.main
    : quality
      ? getQualityColor(quality, theme.palette.mode)
      : primaryColor

  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: 'auto minmax(0, 1fr) auto',
        alignItems: 'center',
        columnGap: '6px',
        height: 27,
        minWidth: 0,
      }}
    >
      <Box display="flex" alignItems="center" gap="5px" sx={{ minWidth: 0, flexShrink: 0 }}>
        <Box
          component="span"
          sx={{
            width: 6,
            height: 6,
            borderRadius: '50%',
            bgcolor: failed ? theme.palette.error.main : lineColor,
            flex: '0 0 auto',
          }}
        />
        <Typography
          component="span"
          sx={{ fontSize: '0.66rem', color: mutedColor, lineHeight: 1, fontWeight: 500, width: 24 }}
        >
          {label}
        </Typography>
        <Typography
          component="span"
          sx={{
            fontSize: '0.72rem',
            fontWeight: 650,
            color: valueColor,
            lineHeight: 1,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {failed ? 'x' : formatLatency(latency)}
        </Typography>
      </Box>

      <Box sx={{ minWidth: 0, height: 22 }}>
        <LatencySpark history={history} latency={latency} color={lineColor} />
      </Box>

      <Typography
        component="span"
        sx={{
          fontSize: '0.62rem',
          color: mutedColor,
          whiteSpace: 'nowrap',
          fontVariantNumeric: 'tabular-nums',
          textAlign: 'right',
        }}
      >
        Avg {formatLatency(avgLatency)}
      </Typography>
    </Box>
  )
}

export function ConnectionStatus({ qosInfo, connectivity, latencyHistory }: ConnectionStatusProps) {
  const theme = useTheme()
  const mode = theme.palette.mode
  const mutedColor = theme.palette.text.secondary
  const primaryColor = theme.palette.text.primary
  const dividerColor = theme.palette.divider
  const downColor = mode === 'dark' ? '#4ADE80' : '#16A34A'
  const upColor = mode === 'dark' ? '#60A5FA' : '#2563EB'

  const ipv4Latency = connectivity?.ipv4?.success === false ? undefined : connectivity?.ipv4?.latency_ms
  const ipv6Latency = connectivity?.ipv6?.success === false ? undefined : connectivity?.ipv6?.latency_ms
  const ipv4Quality = getLatencyQuality(ipv4Latency)
  const ipv6Quality = getLatencyQuality(ipv6Latency)

  const validQualities = [ipv4Quality, ipv6Quality].filter((item): item is LatencyQualityKey => item !== null)
  const worstQuality = validQualities.length > 0
    ? validQualities.reduce((worst, current) => (
      LATENCY_QUALITY[current].severity > LATENCY_QUALITY[worst].severity ? current : worst
    ))
    : null
  const allFailed = connectivity?.ipv4?.success === false && connectivity?.ipv6?.success === false
  const badgeLabel = worstQuality
    ? LATENCY_QUALITY[worstQuality].label
    : allFailed
      ? LATENCY_QUALITY.bad.label
      : '检测中'
  const badgeColor = worstQuality
    ? getQualityColor(worstQuality, mode)
    : allFailed
      ? getQualityColor('bad', mode)
      : undefined

  const qosItems = [
    { label: 'QCI', value: qosInfo?.qci ?? '-' },
    { label: '下行', value: qosInfo?.dl_speed ? `${(qosInfo.dl_speed / 1000).toFixed(0)} Mbps` : '-' },
    { label: '上行', value: qosInfo?.ul_speed ? `${(qosInfo.ul_speed / 1000).toFixed(0)} Mbps` : '-' },
  ]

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
          icon={<Security />}
          title="连接质量"
          marginBottom={0.75}
          right={<StatusBadge color={badgeColor}>{badgeLabel}</StatusBadge>}
        />

        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
            pb: 0.75,
            mb: 0.25,
            borderBottom: '1px solid',
            borderColor: dividerColor,
            flex: '0 0 auto',
          }}
        >
          {qosItems.map((item, index) => (
            <Box
              key={item.label}
              sx={{
                minWidth: 0,
                pl: index > 0 ? 1 : 0,
                borderLeft: index > 0 ? '1px solid' : 'none',
                borderColor: dividerColor,
              }}
            >
              <Typography component="div" sx={{ fontSize: '0.6rem', color: mutedColor, lineHeight: 1.2 }}>
                {item.label}
              </Typography>
              <Typography
                component="div"
                noWrap
                sx={{
                  mt: '2px',
                  fontSize: '0.7rem',
                  fontWeight: 600,
                  color: primaryColor,
                  lineHeight: 1.2,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {item.value}
              </Typography>
            </Box>
          ))}
        </Box>

        <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-evenly' }}>
          <LatencyRow
            label="IPv4"
            latency={connectivity?.ipv4?.latency_ms}
            history={latencyHistory.ipv4}
            success={connectivity?.ipv4?.success}
            lineColor={downColor}
            quality={ipv4Quality}
          />
          <LatencyRow
            label="IPv6"
            latency={connectivity?.ipv6?.latency_ms}
            history={latencyHistory.ipv6}
            success={connectivity?.ipv6?.success}
            lineColor={upColor}
            quality={ipv6Quality}
          />
        </Box>
      </CardContent>
    </Card>
  )
}
