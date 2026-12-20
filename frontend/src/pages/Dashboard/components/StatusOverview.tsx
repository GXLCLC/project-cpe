import { Box, Card, CardContent, Typography, useTheme } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { formatCarrierName, getCarrierLogo } from '@/utils/carriers'
import { BentoProgress, StatusBadge, SoftPill } from './bento'
import type { CellsResponse, NetworkInfo } from '@/api/types'

interface StatusOverviewProps {
  networkInfo: NetworkInfo | null
  cellsInfo: CellsResponse | null
}

// 面板右侧 5 格信号柱高度（由低到高）
const PANEL_BAR_HEIGHTS = [8, 13, 18, 23, 28]

interface RsrpQuality {
  label: string
  light: string
  dark: string
  bars: number
}

// 信号强度分级（浅色 / 深色两套配色），bars 为点亮的格数
const getRsrpQuality = (dbm: number | null): RsrpQuality | null => {
  if (dbm === null) return null
  if (dbm >= -75) return { label: '强', light: '#15803D', dark: '#4ADE80', bars: 5 }
  if (dbm >= -85) return { label: '良好', light: '#16A34A', dark: '#22C55E', bars: 4 }
  if (dbm >= -95) return { label: '一般', light: '#D97706', dark: '#FBBF24', bars: 3 }
  if (dbm >= -105) return { label: '较弱', light: '#EA580C', dark: '#FB923C', bars: 2 }
  return { label: '很差', light: '#DC2626', dark: '#F87171', bars: 1 }
}

// 模组信号字段为原始值 ×100（如 -7517 表示 -75.17 dBm / -393 表示 -3.93 dB）
const parseScaledDb = (raw: string | number | undefined): number | null => {
  if (raw === undefined || raw === null || raw === '') return null
  const value = typeof raw === 'string' ? parseFloat(raw) : raw
  if (!Number.isFinite(value)) return null
  return value / 100
}

const getRegistrationState = (status?: string): { label: string; state: 'ok' | 'warn' | 'danger' } => {
  const raw = (status || '').toLowerCase()
  if (raw === 'registered') return { label: '已注册', state: 'ok' }
  if (raw === 'emergency') return { label: '仅紧急服务', state: 'danger' }
  if (raw === 'denied') return { label: '已拒绝', state: 'danger' }
  if (raw === 'searching') return { label: '搜索中', state: 'warn' }
  if (raw === 'unregistered') return { label: '未注册', state: 'warn' }
  return { label: '未知', state: 'warn' }
}

// 运营商展示名归一化：修正模组返回的全大写/缩写（如 CHINA UNION → China Unicom）
const normalizeOperatorName = (raw: string): string => {
  const name = raw.trim()
  if (!name) return '未知运营商'
  const upper = name.toUpperCase()
  if (upper.includes('UNICOM') || upper === 'CHINA UNION') return 'China Unicom'
  if (upper.includes('MOBILE')) return 'China Mobile'
  if (upper.includes('TELECOM')) return 'China Telecom'
  if (upper.includes('BROADNET') || upper === 'CBN') return 'China Broadnet'
  return name
}

const getTechLabel = (tech: string): string => {
  const raw = tech.toLowerCase()
  if (raw.includes('nr')) return '5G NR'
  if (raw.includes('lte')) return '4G LTE'
  return ''
}

export function StatusOverview({ networkInfo, cellsInfo }: StatusOverviewProps) {
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const mutedColor = theme.palette.text.secondary
  const primaryColor = theme.palette.text.primary
  const dividerColor = theme.palette.divider

  const servingCell = cellsInfo?.cells?.find((cell) => cell.is_serving) ?? cellsInfo?.cells?.[0]
  const techRaw = (servingCell?.tech || cellsInfo?.serving_cell?.tech || '').toLowerCase()

  const strength = Math.min(100, Math.max(0, Math.round(networkInfo?.signal_strength ?? 0)))
  const band = servingCell?.band
  const bandLabel = band ? String(band).toUpperCase() : '—'
  const mcc = networkInfo?.mcc
  const mnc = networkInfo?.mnc
  const rawOperatorName = networkInfo?.operator_name?.trim() || ''
  const mappedOperatorName = mcc && mnc ? formatCarrierName(mcc, mnc) : ''
  const operatorName = normalizeOperatorName(
    rawOperatorName && !/^\d+$/.test(rawOperatorName) ? rawOperatorName : mappedOperatorName
  )
  const carrierLogo = getCarrierLogo(mcc, mnc)

  const rsrpDbm = parseScaledDb(servingCell?.rsrp ?? servingCell?.ssb_rsrp)
  const rsrpQuality = getRsrpQuality(rsrpDbm)
  const rsrpColor = rsrpQuality
    ? (isDark ? rsrpQuality.dark : rsrpQuality.light)
    : mutedColor
  const hasSignal = rsrpQuality !== null || networkInfo?.signal_strength !== undefined
  const litBars = hasSignal
    ? (rsrpQuality?.bars ?? Math.max(1, Math.min(5, Math.round(strength / 20))))
    : 0
  const qualityLabel = hasSignal
    ? (rsrpQuality?.label ?? (strength >= 80 ? '强' : strength >= 60 ? '良好' : strength >= 40 ? '一般' : '较弱'))
    : '未知'
  const rsrpDbmText = rsrpDbm !== null ? `${rsrpDbm.toFixed(0)} dBm` : '-'

  const registration = getRegistrationState(networkInfo?.registration_status)
  const successColor = isDark ? '#4ADE80' : '#16A34A'
  const techLabel = getTechLabel(techRaw)
  const subtitle = techLabel ? `蜂窝网络 · ${techLabel}` : '蜂窝网络'
  const bandAccent = isDark ? '#93C5FD' : '#2563EB'
  const bandBg = isDark ? alpha('#60A5FA', 0.16) : '#EFF6FF'
  const panelBg = isDark ? 'rgba(255,255,255,0.035)' : '#F7F9FC'
  const panelBorder = isDark ? 'rgba(255,255,255,0.07)' : '#EEF2F7'
  const barEmptyColor = isDark ? 'rgba(255,255,255,0.16)' : '#E4E4E7'

  return (
    <Card sx={{ height: '100%', minHeight: 0 }}>
      <CardContent
        sx={{
          height: '100%',
          minHeight: 0,
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          p: '12px 14px !important',
        }}
      >
        {/* 顶部第一行：运营商 SVG Logo + 名称 + 状态徽标 */}
        <Box display="flex" alignItems="center" gap="7px" sx={{ minWidth: 0, flex: '0 0 auto' }}>
          <Box
            component="img"
            src={carrierLogo || undefined}
            alt={operatorName}
            sx={{
              width: 32,
              height: 32,
              flex: '0 0 auto',
              borderRadius: '9px',
              border: '1px solid',
              borderColor: dividerColor,
              bgcolor: '#fff',
              objectFit: 'contain',
              p: '4px',
              boxSizing: 'border-box',
              display: carrierLogo ? 'block' : 'none',
              boxShadow: isDark ? 'none' : '0 1px 2px rgba(0, 0, 0, 0.05)',
            }}
          />
          <Box sx={{ flex: '1 1 auto', minWidth: 0 }}>
            <Typography
              component="div"
              noWrap
              title={operatorName}
              sx={{
                fontSize: '0.9rem',
                fontWeight: 700,
                letterSpacing: '-0.02em',
                color: primaryColor,
                lineHeight: 1.15,
              }}
            >
              {operatorName}
            </Typography>
          </Box>
          <Box sx={{ flex: '0 0 auto' }}>
            <StatusBadge
              state={registration.state}
              color={registration.state === 'ok' ? successColor : undefined}
            >
              {registration.label}
            </StatusBadge>
          </Box>
        </Box>

        {/* 顶部第二行：网络制式 + 频段胶囊（独立成行，3 列窄卡下不被压缩截断） */}
        <Box display="flex" alignItems="center" gap="5px" sx={{ mt: '4px', minWidth: 0, flex: '0 0 auto' }}>
          <Typography
            component="span"
            noWrap
            sx={{ fontSize: '0.62rem', color: mutedColor, lineHeight: 1, whiteSpace: 'nowrap', flex: '0 0 auto' }}
          >
            {subtitle}
          </Typography>
          <SoftPill
            title={`当前频段 ${bandLabel}`}
            height={18}
            fontSize="0.58rem"
            sx={{
              px: '6px',
              borderRadius: '6px',
              color: bandAccent,
              bgcolor: bandBg,
              borderColor: alpha(bandAccent, 0.28),
              fontWeight: 650,
            }}
          >
            {bandLabel}
          </SoftPill>
        </Box>

        {/* 信号质量面板（百分比 + 进度条 + 5 格信号柱），填满剩余高度 */}
        <Box
          sx={{
            mt: '6px',
            flex: '1 1 auto',
            minHeight: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            p: '6px 10px',
            borderRadius: '10px',
            border: '1px solid',
            borderColor: panelBorder,
            bgcolor: panelBg,
            minWidth: 0,
          }}
        >
          <Box sx={{ flex: '1 1 auto', minWidth: 0 }}>
            <Typography
              component="div"
              sx={{ fontSize: '0.56rem', color: 'text.secondary', lineHeight: 1.1, whiteSpace: 'nowrap' }}
            >
              信号质量
            </Typography>
            <Box display="flex" alignItems="baseline" gap="1px" sx={{ mt: '1px', minWidth: 0 }}>
              <Typography
                component="span"
                sx={{
                  fontSize: '1.4rem',
                  fontWeight: 700,
                  letterSpacing: '-0.03em',
                  color: primaryColor,
                  lineHeight: 1.05,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {strength}
              </Typography>
              <Typography
                component="span"
                sx={{ fontSize: '0.7rem', fontWeight: 600, color: mutedColor, lineHeight: 1 }}
              >
                %
              </Typography>
            </Box>
            <BentoProgress value={strength} state="ok" height={5} sx={{ mt: '5px' }} />
          </Box>
          <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px', flex: '0 0 auto' }}>
            <Box
              component="span"
              role="img"
              aria-label={`信号强度 ${qualityLabel}，约 ${litBars}/5 格，RSRP ${rsrpDbmText}`}
              title={`RSRP ${rsrpDbmText}${rsrpQuality ? ` · ${rsrpQuality.label}` : ''}`}
              sx={{
                display: 'inline-flex',
                alignItems: 'flex-end',
                gap: '3px',
                height: 30,
              }}
            >
              {PANEL_BAR_HEIGHTS.map((height, index) => (
                <Box
                  key={height}
                  component="span"
                  sx={{
                    width: 6,
                    height: height + 2,
                    borderRadius: '2px',
                    bgcolor: index < litBars ? rsrpColor : barEmptyColor,
                  }}
                />
              ))}
            </Box>
            <Typography
              component="span"
              sx={{ fontSize: '0.54rem', color: 'text.secondary', lineHeight: 1, whiteSpace: 'nowrap' }}
            >
              {qualityLabel} · {litBars}/5 格
            </Typography>
          </Box>
        </Box>
      </CardContent>
    </Card>
  )
}
