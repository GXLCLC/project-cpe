import { Box, Card, CardContent, Typography, useTheme } from '@mui/material'
import { SimCard } from '@mui/icons-material'
import { alpha } from '@mui/material/styles'
import { formatCarrierName, getCarrierLogo } from '@/utils/carriers'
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

const SIGNAL_BAR_HEIGHTS = [5, 8, 11, 14, 17]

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
        gap: '5px',
        whiteSpace: 'nowrap',
        lineHeight: 1.15,
        minWidth: 0,
      }}
    >
      <Box component="em" sx={{ fontStyle: 'normal', fontSize: '0.58rem', color: 'text.secondary' }}>
        {label}
      </Box>
      <Box
        component="b"
        sx={{
          fontSize: '0.68rem',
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
    cellsInfo?.serving_cell?.tech ||
    servingCell?.tech ||
    networkInfo?.technology_preference ||
    ''
  ).toLowerCase()
  const techLabel = techRaw.includes('nr') || techRaw.includes('5g')
    ? '5G NR'
    : techRaw.includes('lte')
      ? '4G LTE'
      : techRaw
        ? techRaw.toUpperCase()
        : '—'

  const strength = Math.min(100, Math.max(0, Math.round(networkInfo?.signal_strength ?? 0)))
  const band = servingCell?.band
  const bandLabel = band ? String(band).toUpperCase() : '—'
  const mcc = networkInfo?.mcc || simInfo?.mcc
  const mnc = networkInfo?.mnc || simInfo?.mnc
  const rawOperatorName = networkInfo?.operator_name?.trim() || ''
  const mappedOperatorName = mcc && mnc ? formatCarrierName(mcc, mnc) : ''
  const operatorName = (rawOperatorName && !/^\d+$/.test(rawOperatorName) ? rawOperatorName : mappedOperatorName)
    || rawOperatorName || mappedOperatorName || '未知运营商'
  const carrierLogo = getCarrierLogo(mcc, mnc)

  const rsrpDbm = parseRsrpDbm(servingCell?.rsrp ?? servingCell?.ssb_rsrp)
  const rsrpQuality = getRsrpQuality(rsrpDbm)
  const rsrpColor = rsrpQuality
    ? (isDark ? rsrpQuality.dark : rsrpQuality.light)
    : mutedColor
  const litBars = rsrpQuality?.bars ?? Math.max(1, Math.min(5, Math.round(strength / 20)))
  const rsrpDbmText = rsrpDbm !== null ? `${rsrpDbm.toFixed(0)} dBm` : '-'

  const phoneRaw = simInfo?.phone_numbers?.[0] || ''
  const phoneText = maskPhone(phoneRaw)
  const iccidText = maskTail(simInfo?.iccid || '', 4, 4)
  const mccMncText = `${mcc || '-'} / ${mnc || '-'}`
  const simPresent = Boolean(simInfo?.present)

  // 彩色胶囊强调色（浅/深主题）
  const techAccent = (theme.palette.primary as { main: string }).main
  const bandAccent = isDark ? '#A78BFA' : '#7C3AED'
  const panelBg = isDark ? 'rgba(255,255,255,0.025)' : '#FAFAFA'

  return (
    <Card sx={{ height: '100%', minHeight: 0 }}>
      <CardContent
        sx={{
          height: '100%',
          minHeight: 0,
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          gap: '10px',
          p: '14px 18px !important',
        }}
      >
        {/* 身份行：运营商 logo → 运营商名称 → 信号条 → 信号百分比 → 5G/4G 与频段胶囊 */}
        <Box
          display="flex"
          alignItems="center"
          gap="8px"
          sx={{ minWidth: 0, flexWrap: 'nowrap' }}
        >
          <Box
            component="img"
            src={carrierLogo || undefined}
            alt={operatorName}
            sx={{
              width: 32,
              height: 32,
              flex: '0 0 auto',
              borderRadius: '8px',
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
          <Typography
            component="span"
            noWrap
            sx={{
              fontSize: '0.96rem',
              fontWeight: 600,
              letterSpacing: '-0.015em',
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
              height: 20,
              px: '1px',
              color: rsrpColor,
              flex: '0 0 auto',
            }}
          >
            {SIGNAL_BAR_HEIGHTS.map((height, index) => (
              <Box
                key={height}
                component="span"
                sx={{
                  width: 3,
                  height: height + 2,
                  borderRadius: '1px',
                  bgcolor: rsrpColor,
                  opacity: index < litBars ? 1 : 0.22,
                }}
              />
            ))}
          </Box>
          <Typography
            component="span"
            sx={{
              fontSize: '0.96rem',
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
          <Box
            component="span"
            sx={{
              display: 'inline-flex',
              alignItems: 'center',
              height: 22,
              px: 1,
              borderRadius: '999px',
              border: '1px solid',
              borderColor: alpha(techAccent, 0.3),
              bgcolor: alpha(techAccent, 0.08),
              color: techAccent,
              fontSize: '0.64rem',
              fontWeight: 600,
              lineHeight: 1,
              whiteSpace: 'nowrap',
              flex: '0 0 auto',
            }}
          >
            {techLabel}
          </Box>
          <Box
            component="span"
            sx={{
              display: 'inline-flex',
              alignItems: 'center',
              height: 22,
              px: 1,
              borderRadius: '999px',
              border: '1px solid',
              borderColor: alpha(bandAccent, 0.3),
              bgcolor: alpha(bandAccent, 0.08),
              color: bandAccent,
              fontSize: '0.64rem',
              fontWeight: 650,
              lineHeight: 1,
              whiteSpace: 'nowrap',
              fontFamily: '"Geist Mono", "Cascadia Mono", Consolas, monospace',
              flex: '0 0 auto',
            }}
          >
            {bandLabel}
          </Box>
        </Box>

        {/* SIM 卡信息：并入 Hero 中部（不含首选语言） */}
        <Box
          sx={{
            border: '1px solid',
            borderColor: dividerColor,
            borderRadius: '10px',
            bgcolor: panelBg,
            p: '8px 11px',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
            minWidth: 0,
          }}
        >
          <Box display="flex" alignItems="center" gap="5px" sx={{ minWidth: 0 }}>
            <SimCard sx={{ fontSize: 13, color: mutedColor }} />
            <Typography
              component="span"
              sx={{ fontSize: '0.6rem', fontWeight: 600, color: mutedColor, lineHeight: 1 }}
            >
              SIM 卡信息
            </Typography>
            <Box
              component="span"
              sx={{
                ml: 'auto',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                height: 18,
                px: '7px',
                borderRadius: '999px',
                border: '1px solid',
                borderColor: simPresent ? alpha('#16A34A', 0.34) : alpha('#DC2626', 0.3),
                bgcolor: simPresent
                  ? alpha(isDark ? '#4ADE80' : '#16A34A', 0.08)
                  : alpha('#DC2626', 0.08),
                color: simPresent ? (isDark ? '#4ADE80' : '#16A34A') : (isDark ? '#F87171' : '#DC2626'),
                fontSize: '0.55rem',
                fontWeight: 600,
                lineHeight: 1,
                whiteSpace: 'nowrap',
              }}
            >
              <Box
                component="span"
                sx={{
                  width: 5,
                  height: 5,
                  borderRadius: '50%',
                  bgcolor: 'currentColor',
                  flex: '0 0 auto',
                }}
              />
              {simPresent ? '已插入' : '未插入'}
            </Box>
          </Box>
          <Box
            display="flex"
            alignItems="center"
            gap="14px"
            sx={{ minWidth: 0, flexWrap: 'wrap' }}
          >
            <SimMiniField label="手机号码" value={phoneText} />
            <SimMiniField label="ICCID" value={iccidText} />
            <SimMiniField label="MCC / MNC" value={mccMncText} />
          </Box>
        </Box>
      </CardContent>
    </Card>
  )
}
