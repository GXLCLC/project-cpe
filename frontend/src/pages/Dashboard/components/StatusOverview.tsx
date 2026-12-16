import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Box, Button, Card, CardContent, Typography, useTheme } from '@mui/material'
import { NorthEast, Schedule } from '@mui/icons-material'
import { alpha } from '@mui/material/styles'
import { formatCarrierName, getCarrierLogo } from '@/utils/carriers'
import { formatBytes } from '../utils'
import { StatusBadge } from './bento'
import type {
  DeviceInfo,
  NetworkInfo,
  CellsResponse,
  AirplaneModeResponse,
  ImsStatusResponse,
  RoamingResponse,
  SimInfo,
  SystemStatsResponse,
} from '@/api/types'

interface StatusOverviewProps {
  deviceInfo: DeviceInfo | null
  networkInfo: NetworkInfo | null
  cellsInfo: CellsResponse | null
  airplaneMode: AirplaneModeResponse | null
  imsStatus: ImsStatusResponse | null
  roaming?: RoamingResponse | null
  dataStatus?: boolean
  simInfo?: SimInfo | null
  systemStats?: SystemStatsResponse | null
}

const SIGNAL_BAR_HEIGHTS = [5, 8, 11, 14, 17]

const formatLocalTime = (date: Date) => {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

const getRegistrationLabel = (status?: string) => {
  switch (status) {
    case 'registered':
      return '已注册'
    case 'roaming':
      return '漫游'
    case 'searching':
      return '搜索中'
    case 'denied':
      return '被拒绝'
    case 'unknown':
      return '未知'
    default:
      return status || '未注册'
  }
}

const formatSignalDbm = (raw: string | number | undefined): string => {
  if (raw === undefined || raw === null || raw === '') return '-'
  const value = typeof raw === 'string' ? parseFloat(raw) : raw
  if (!Number.isFinite(value)) return '-'
  const dbm = value / 100
  return `${dbm.toFixed(0)} dBm`
}

export function StatusOverview({
  deviceInfo,
  networkInfo,
  cellsInfo,
  airplaneMode,
  imsStatus,
  roaming,
  dataStatus = false,
  simInfo,
  systemStats,
}: StatusOverviewProps) {
  const navigate = useNavigate()
  const theme = useTheme()
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const servingCell = cellsInfo?.cells?.find((cell) => cell.is_serving) ?? cellsInfo?.cells?.[0]
  const techRaw = (
    cellsInfo?.serving_cell?.tech ||
    servingCell?.tech ||
    networkInfo?.technology_preference ||
    ''
  ).toLowerCase()
  const techLabel = techRaw.includes('nr') || techRaw.includes('5g')
    ? '5G'
    : techRaw.includes('lte')
      ? '4G'
      : techRaw
        ? techRaw.toUpperCase()
        : '—'

  const online = Boolean(deviceInfo?.online)
  const strength = Math.min(100, Math.max(0, Math.round(networkInfo?.signal_strength ?? 0)))
  const activeBars = Math.max(1, Math.min(5, Math.round(strength / 20)))
  const band = servingCell?.band
  const registrationLabel = getRegistrationLabel(networkInfo?.registration_status)
  const mcc = networkInfo?.mcc || simInfo?.mcc
  const mnc = networkInfo?.mnc || simInfo?.mnc
  const rawOperatorName = networkInfo?.operator_name?.trim() || ''
  const mappedOperatorName = mcc && mnc ? formatCarrierName(mcc, mnc) : ''
  const operatorName = (rawOperatorName && !/^\d+$/.test(rawOperatorName) ? rawOperatorName : mappedOperatorName)
    || rawOperatorName || mappedOperatorName || '未知运营商'
  const carrierLogo = getCarrierLogo(mcc, mnc)
  const rsrpText = formatSignalDbm(servingCell?.rsrp ?? servingCell?.ssb_rsrp)

  const interfaces = systemStats?.network_speed?.interfaces ?? []
  const totalRx = interfaces.reduce((sum, item) => sum + item.total_rx_bytes, 0)
  const totalTx = interfaces.reduce((sum, item) => sum + item.total_tx_bytes, 0)
  const totalTraffic = totalRx + totalTx

  const subtitle = [operatorName, techLabel, band, registrationLabel].filter(Boolean).join(' · ')
  const mutedColor = theme.palette.text.secondary
  const primaryColor = theme.palette.text.primary
  const dividerColor = theme.palette.divider

  const heroStatus = [
    { label: '数据连接', active: dataStatus },
    { label: '漫游', active: Boolean(roaming?.roaming_allowed) },
    { label: '飞行模式', active: Boolean(airplaneMode?.enabled) },
    ...(imsStatus?.registered ? [{ label: 'VoLTE', active: true }] : []),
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
          p: '18px !important',
        }}
      >
        <Box display="flex" alignItems="center" justifyContent="space-between" gap={1}>
          <StatusBadge state={online ? 'ok' : 'danger'}>
            {online ? '在线' : '离线'} · {techLabel}
          </StatusBadge>
          <Box
            display="inline-flex"
            alignItems="center"
            gap="5px"
            sx={{ color: mutedColor, fontSize: '0.66rem', whiteSpace: 'nowrap' }}
          >
            <Schedule sx={{ fontSize: 12 }} />
            更新于 {formatLocalTime(now)}
          </Box>
        </Box>

        <Typography
          component="h2"
          sx={{
            mt: 2,
            fontSize: { xs: '1.3rem', sm: '1.5rem' },
            lineHeight: 1.15,
            fontWeight: 650,
            letterSpacing: '-0.035em',
            color: primaryColor,
          }}
        >
          {techLabel === '—' ? '网络状态' : `${techLabel} 网络${online ? '已连接' : '未连接'}`}
        </Typography>

        <Box
          display="flex"
          alignItems="center"
          gap={0.5}
          sx={{ mt: 0.75, minWidth: 0, color: mutedColor, fontSize: '0.74rem' }}
        >
          {carrierLogo && (
            <Box
              component="img"
              src={carrierLogo}
              alt={operatorName}
              sx={{
                width: 19,
                height: 19,
                flex: '0 0 auto',
                mr: 0.4,
                borderRadius: '5px',
                border: '1px solid',
                borderColor: dividerColor,
                bgcolor: '#fff',
                objectFit: 'contain',
                p: '2px',
                boxSizing: 'border-box',
              }}
            />
          )}
          <Typography component="span" variant="inherit" noWrap>
            {subtitle}
          </Typography>
        </Box>

        <Box
          sx={{
            mt: 1.75,
            display: 'grid',
            gridTemplateColumns: '1.08fr 1fr 1fr',
            borderTop: '1px solid',
            borderBottom: '1px solid',
            borderColor: dividerColor,
            py: 1.25,
          }}
        >
          <Box sx={{ minWidth: 0, pr: 1.5 }}>
            <Typography component="div" sx={{ fontSize: '0.66rem', color: mutedColor, lineHeight: 1.2 }}>
              信号强度
            </Typography>
            <Box display="flex" alignItems="center" gap={0.75} sx={{ mt: '4px', lineHeight: 1.25 }}>
              <Box display="inline-flex" alignItems="flex-end" gap="2px" sx={{ height: 17 }}>
                {SIGNAL_BAR_HEIGHTS.map((height, index) => (
                  <Box
                    key={height}
                    component="span"
                    sx={{
                      width: 3,
                      height,
                      borderRadius: '1px',
                      bgcolor: primaryColor,
                      opacity: index < activeBars ? 1 : 0.22,
                    }}
                  />
                ))}
              </Box>
              <Typography
                component="span"
                sx={{
                  fontSize: '1.18rem',
                  fontWeight: 600,
                  letterSpacing: '-0.03em',
                  color: primaryColor,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {strength}%
              </Typography>
            </Box>
            <Typography
              component="div"
              noWrap
              sx={{ mt: '3px', fontSize: '0.66rem', color: mutedColor }}
            >
              RSRP {rsrpText}
            </Typography>
          </Box>

          <Box sx={{ minWidth: 0, px: 1.5, borderLeft: '1px solid', borderColor: dividerColor }}>
            <Typography component="div" sx={{ fontSize: '0.66rem', color: mutedColor, lineHeight: 1.2 }}>
              运营商
            </Typography>
            <Typography
              component="div"
              noWrap
              sx={{
                mt: '4px',
                fontSize: '1.18rem',
                lineHeight: 1.25,
                fontWeight: 600,
                letterSpacing: '-0.03em',
                color: primaryColor,
              }}
            >
              {operatorName}
            </Typography>
            <Typography
              component="div"
              noWrap
              sx={{ mt: '3px', fontSize: '0.66rem', color: mutedColor }}
            >
              MCC / MNC · {mcc || '-'} / {mnc || '-'}
            </Typography>
          </Box>

          <Box sx={{ minWidth: 0, pl: 1.5, borderLeft: '1px solid', borderColor: dividerColor }}>
            <Typography component="div" sx={{ fontSize: '0.66rem', color: mutedColor, lineHeight: 1.2 }}>
              累计流量
            </Typography>
            <Typography
              component="div"
              noWrap
              sx={{
                mt: '4px',
                fontSize: '1.18rem',
                lineHeight: 1.25,
                fontWeight: 600,
                letterSpacing: '-0.03em',
                color: primaryColor,
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              {totalTraffic > 0 ? formatBytes(totalTraffic) : '-'}
            </Typography>
            <Typography
              component="div"
              noWrap
              sx={{ mt: '3px', fontSize: '0.66rem', color: mutedColor, fontVariantNumeric: 'tabular-nums' }}
            >
              ↓ {formatBytes(totalRx)} / ↑ {formatBytes(totalTx)}
            </Typography>
          </Box>
        </Box>

        <Box
          sx={{
            mt: 'auto',
            pt: 1.5,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 1,
            flexWrap: 'wrap',
          }}
        >
          <Box
            display="flex"
            alignItems="center"
            gap={1.25}
            sx={{ fontSize: '0.64rem', color: mutedColor, whiteSpace: 'nowrap' }}
          >
            {heroStatus.map((item) => (
              <Box component="span" key={item.label} display="inline-flex" alignItems="center" gap="5px">
                <Box
                  component="span"
                  sx={{
                    width: 5,
                    height: 5,
                    borderRadius: '50%',
                    bgcolor: item.active ? '#16A34A' : primaryColor,
                    opacity: item.active ? 1 : 0.32,
                  }}
                />
                {item.label} {item.active ? '开' : '关'}
              </Box>
            ))}
          </Box>
          <Button
            size="small"
            variant="outlined"
            onClick={() => void navigate('/device')}
            endIcon={<NorthEast sx={{ fontSize: '12px !important' }} />}
            sx={{
              height: 28,
              px: 1.25,
              borderRadius: '7px',
              borderColor: dividerColor,
              color: primaryColor,
              bgcolor: 'transparent',
              fontSize: '0.66rem',
              fontWeight: 500,
              whiteSpace: 'nowrap',
              '&:hover': {
                borderColor: dividerColor,
                bgcolor: alpha(primaryColor, 0.05),
              },
            }}
          >
            设备详情
          </Button>
        </Box>
      </CardContent>
    </Card>
  )
}
