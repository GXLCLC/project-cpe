import { Box, Card, CardContent, Typography, useTheme } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { formatCarrierName, getCarrierLogo } from '@/utils/carriers'
import { StatusBadge, SoftPill, type ThresholdState } from './bento'
import { RatBadge } from '@/components/RatBadge'
import type {
  CellsResponse,
  NetworkInfo,
  SimInfo,
} from '@/api/types'

interface StatusOverviewProps {
  networkInfo: NetworkInfo | null
  cellsInfo: CellsResponse | null
  simInfo?: SimInfo | null
}

const SIGNAL_BAR_HEIGHTS = [6, 10, 14, 18, 22]

interface RsrpQuality {
  label: string
  light: string
  dark: string
  bars: number
}

// 信号强度图标颜色按 RSRP 分级（浅色 / 深色两套）
const getRsrpQuality = (dbm: number | null): RsrpQuality | null => {
  if (dbm === null) return null
  if (dbm >= -75) return { label: '强', light: '#15803D', dark: '#4ADE80', bars: 5 }
  if (dbm >= -85) return { label: '良好', light: '#16A34A', dark: '#22C55E', bars: 4 }
  if (dbm >= -95) return { label: '一般', light: '#D97706', dark: '#FBBF24', bars: 3 }
  if (dbm >= -105) return { label: '较弱', light: '#EA580C', dark: '#FB923C', bars: 2 }
  return { label: '很差', light: '#DC2626', dark: '#F87171', bars: 1 }
}

const parseRsrpDbm = (raw: string | number | undefined): number | null => {
  if (raw === undefined || raw === null || raw === '') return null
  const value = typeof raw === 'string' ? parseFloat(raw) : raw
  if (!Number.isFinite(value)) return null
  // 后端返回原始值 ×100（如 -7117 表示 -71.17 dBm）
  return value / 100
}

const getRegistrationState = (status?: string): { label: string; state: ThresholdState } => {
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

function HeroMetric({ label, value, title }: { label: string; value: string; title?: string }) {
  return (
    <Box
      component="span"
      title={title}
      sx={{
        display: 'inline-flex',
        alignItems: 'baseline',
        gap: '5px',
        whiteSpace: 'nowrap',
        minWidth: 0,
        lineHeight: 1,
      }}
    >
      <Box component="em" sx={{ fontStyle: 'normal', fontSize: '0.62rem', color: 'text.secondary' }}>
        {label}
      </Box>
      <Box
        component="b"
        sx={{
          fontSize: '0.72rem',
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

export function StatusOverview({
  networkInfo,
  cellsInfo,
  simInfo,
}: StatusOverviewProps) {
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const mutedColor = theme.palette.text.secondary
  const primaryColor = theme.palette.text.primary
  const dividerColor = theme.palette.divider

  const servingCell = cellsInfo?.cells?.find((cell) => cell.is_serving) ?? cellsInfo?.cells?.[0]
  const techRaw = (
    servingCell?.tech ||
    cellsInfo?.serving_cell?.tech ||
    networkInfo?.technology_preference ||
    ''
  ).toLowerCase()

  const strength = Math.min(100, Math.max(0, Math.round(networkInfo?.signal_strength ?? 0)))
  const band = servingCell?.band
  const bandLabel = band ? String(band).toUpperCase() : '—'
  const mcc = networkInfo?.mcc || simInfo?.mcc
  const mnc = networkInfo?.mnc || simInfo?.mnc
  const rawOperatorName = networkInfo?.operator_name?.trim() || ''
  const mappedOperatorName = mcc && mnc ? formatCarrierName(mcc, mnc) : ''
  const operatorName = normalizeOperatorName(
    rawOperatorName && !/^\d+$/.test(rawOperatorName) ? rawOperatorName : mappedOperatorName
  )
  const carrierLogo = getCarrierLogo(mcc, mnc)

  const rsrpDbm = parseRsrpDbm(servingCell?.rsrp ?? servingCell?.ssb_rsrp)
  const rsrpQuality = getRsrpQuality(rsrpDbm)
  const rsrpColor = rsrpQuality
    ? (isDark ? rsrpQuality.dark : rsrpQuality.light)
    : mutedColor
  const litBars = rsrpQuality?.bars ?? Math.max(1, Math.min(5, Math.round(strength / 20)))
  const rsrpDbmText = rsrpDbm !== null ? `${rsrpDbm.toFixed(0)} dBm` : '-'
  const arfcnRaw = servingCell?.arfcn ?? servingCell?.earfcn ?? servingCell?.nrarfcn
  const arfcnText = arfcnRaw !== undefined && arfcnRaw !== null && String(arfcnRaw).length > 0
    ? String(arfcnRaw)
    : '-'
  const pciRaw = servingCell?.pci
  const pciText = pciRaw !== undefined && pciRaw !== null && String(pciRaw).length > 0 ? String(pciRaw) : '-'

  const registration = getRegistrationState(networkInfo?.registration_status)
  const bandAccent = isDark ? '#C4B5FD' : '#7C3AED'
  const bandBg = isDark ? alpha('#A78BFA', 0.14) : '#F5F3FF'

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
        {/* 顶部：原「移动网络」标题与图标已移除，运营商 SVG + 名称 + 信号强度条上移并放大 */}
        <Box
          display="flex"
          alignItems="center"
          gap="8px"
          sx={{ minWidth: 0, minHeight: 36, flex: '0 0 auto' }}
        >
          <Box
            component="img"
            src={carrierLogo || undefined}
            alt={operatorName}
            sx={{
              width: 36,
              height: 36,
              flex: '0 0 auto',
              borderRadius: '9px',
              border: '1px solid',
              borderColor: dividerColor,
              bgcolor: '#fff',
              objectFit: 'contain',
              p: '5px',
              boxSizing: 'border-box',
              display: carrierLogo ? 'block' : 'none',
              boxShadow: isDark ? 'none' : '0 1px 2px rgba(0, 0, 0, 0.05)',
            }}
          />
          <Typography
            component="span"
            noWrap
            sx={{
              fontSize: '0.98rem',
              fontWeight: 700,
              letterSpacing: '-0.02em',
              color: primaryColor,
              lineHeight: 1.2,
              minWidth: 0,
            }}
          >
            {operatorName}
          </Typography>

          <Box
            component="span"
            role="img"
            aria-label={`信号强度 ${rsrpQuality?.label ?? '未知'}，RSRP ${rsrpDbmText}`}
            title={`RSRP ${rsrpDbmText}${rsrpQuality ? ` · ${rsrpQuality.label}` : ''}`}
            sx={{
              display: 'inline-flex',
              alignItems: 'flex-end',
              gap: '2px',
              height: 22,
              px: '1px',
              color: rsrpColor,
              flex: '0 0 auto',
              ml: '1px',
            }}
          >
            {SIGNAL_BAR_HEIGHTS.map((height, index) => (
              <Box
                key={height}
                component="span"
                sx={{
                  width: 4,
                  height,
                  borderRadius: '1.2px',
                  bgcolor: rsrpColor,
                  opacity: index < litBars ? 1 : 0.22,
                }}
              />
            ))}
          </Box>
          <Typography
            component="span"
            sx={{
              fontSize: '0.95rem',
              fontWeight: 700,
              letterSpacing: '-0.02em',
              color: primaryColor,
              fontVariantNumeric: 'tabular-nums',
              lineHeight: 1,
              whiteSpace: 'nowrap',
              flex: '0 0 auto',
            }}
          >
            {strength}%
          </Typography>
        </Box>

        {/* 制式与频段胶囊 */}
        <Box sx={{ mt: '8px', display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
          <RatBadge tech={techRaw || servingCell?.tech || cellsInfo?.serving_cell?.tech} />
          <SoftPill
            title={`当前频段 ${bandLabel}`}
            height={20}
            fontSize="0.62rem"
            sx={{
              color: bandAccent,
              bgcolor: bandBg,
              borderColor: alpha(isDark ? '#A78BFA' : '#7C3AED', 0.26),
              fontFamily: '"Geist Mono", "Cascadia Mono", Consolas, monospace',
              fontWeight: 650,
            }}
          >
            {bandLabel}
          </SoftPill>
          <Box sx={{ ml: 'auto', display: 'inline-flex', flex: '0 0 auto' }}>
            <StatusBadge state={registration.state}>{registration.label}</StatusBadge>
          </Box>
        </Box>

        {/* 底部指标：信号 / ARFCN / PCI */}
        <Box
          display="flex"
          alignItems="center"
          gap="10px"
          sx={{ mt: 'auto', pt: '7px', borderTop: '1px solid', borderColor: dividerColor, minWidth: 0 }}
        >
          <HeroMetric label="信号" value={rsrpDbmText} />
          <Box component="span" sx={{ width: '1px', height: 12, bgcolor: dividerColor, flex: '0 0 auto' }} />
          <HeroMetric label="ARFCN" value={arfcnText} />
          <Box component="span" sx={{ width: '1px', height: 12, bgcolor: dividerColor, flex: '0 0 auto' }} />
          <HeroMetric label="PCI" value={pciText} />
        </Box>
      </CardContent>
    </Card>
  )
}
