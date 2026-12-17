import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Box, Button, Card, CardContent, CircularProgress, Tooltip, Typography, useTheme } from '@mui/material'
import { Public, Refresh } from '@mui/icons-material'
import { api } from '@/api'
import { TileHeader, SoftPill } from './bento'
import type { PublicIpCarrier, PublicIpInfo } from '@/api/types'

const RELATIVE_TICK_MS = 30000

// 运营商标签配色（浅色 / 深色）
const CARRIER_ACCENTS: Record<PublicIpCarrier, { light: string; dark: string }> = {
  移动: { light: '#0284C7', dark: '#38BDF8' },
  联通: { light: '#DC2626', dark: '#F87171' },
  电信: { light: '#2563EB', dark: '#60A5FA' },
  广电: { light: '#EA580C', dark: '#FB923C' },
  未知: { light: '#71717A', dark: '#A1A1AA' },
}

const formatRelativeTime = (updatedAt: string | undefined, nowMs: number) => {
  if (!updatedAt) return '尚未更新'
  const timestamp = Date.parse(updatedAt)
  if (!Number.isFinite(timestamp)) return '时间未知'
  const seconds = Math.max(0, Math.floor((nowMs - timestamp) / 1000))
  if (seconds < 60) return '刚刚'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  return `${Math.floor(hours / 24)} 天前`
}

function InfoRow({
  label,
  children,
  divider = true,
}: {
  label: string
  children: ReactNode
  divider?: boolean
}) {
  return (
    <Box
      display="flex"
      alignItems="center"
      justifyContent="space-between"
      gap={1}
      sx={{
        minHeight: 26,
        borderBottom: divider ? '1px solid' : 'none',
        borderColor: 'divider',
        minWidth: 0,
      }}
    >
      <Typography component="span" sx={{ fontSize: '0.68rem', color: 'text.secondary', lineHeight: 1, whiteSpace: 'nowrap' }}>
        {label}
      </Typography>
      <Box display="inline-flex" alignItems="center" gap="6px" sx={{ minWidth: 0 }}>
        {children}
      </Box>
    </Box>
  )
}

const valueSx = {
  fontSize: '0.8rem',
  fontWeight: 650,
  color: 'text.primary',
  lineHeight: 1,
  fontVariantNumeric: 'tabular-nums',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
} as const

/**
 * 公网出口信息卡片（独立网格卡片）
 *
 * 只调用后端 /api/public-ip 与 /api/public-ip/refresh，不直接访问第三方接口。
 */
export function PublicIpCard() {
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const [info, setInfo] = useState<PublicIpInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    const timer = window.setInterval(() => setNowMs(Date.now()), RELATIVE_TICK_MS)
    return () => {
      mountedRef.current = false
      window.clearInterval(timer)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    api.getPublicIp()
      .then((response) => {
        if (cancelled) return
        if (response.status === 'ok' && response.data) {
          setInfo(response.data)
          setMessage(response.data.stale ? (response.data.error || '当前显示的是上次成功结果') : null)
        } else {
          setInfo(null)
          setMessage(response.message || '公网出口信息暂不可用')
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setMessage(error instanceof Error ? error.message : String(error))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const handleRefresh = useCallback(async () => {
    if (refreshing) return
    setRefreshing(true)
    setMessage(null)
    try {
      const response = await api.refreshPublicIp()
      if (!mountedRef.current) return
      if (response.data) {
        setInfo(response.data)
        setNowMs(Date.now())
        if (response.status === 'ok') {
          setMessage(response.data.stale ? (response.data.error || response.message || '刷新失败，已保留上次结果') : null)
        } else {
          setMessage(response.message || '刷新失败')
        }
      } else {
        setMessage(response.message || '刷新失败，公网出口信息暂不可用')
      }
    } catch (error) {
      if (!mountedRef.current) return
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      if (mountedRef.current) setRefreshing(false)
    }
  }, [refreshing])

  const mutedColor = theme.palette.text.secondary
  const carrier: PublicIpCarrier = info?.carrier ?? '未知'
  const carrierAccent = CARRIER_ACCENTS[carrier] ?? CARRIER_ACCENTS.未知
  const carrierColor = isDark ? carrierAccent.dark : carrierAccent.light
  const showStale = Boolean(info) && (Boolean(info?.stale) || Boolean(message))
  const dangerColor = isDark ? '#F87171' : '#DC2626'
  const warnColor = isDark ? '#FBBF24' : '#D97706'
  const successColor = isDark ? '#4ADE80' : '#16A34A'
  const headerColor = loading ? mutedColor : !info ? dangerColor : showStale ? warnColor : mutedColor
  const headerLabel = loading
    ? '查询中'
    : !info
      ? '暂不可用'
      : showStale
        ? '旧缓存'
        : '1 小时更新'
  const footerColor = loading ? mutedColor : !info ? dangerColor : showStale ? warnColor : successColor
  const footerLabel = loading
    ? '正在读取…'
    : !info
      ? '尚未更新'
      : formatRelativeTime(info.updated_at, nowMs)
  const messageColor = info ? warnColor : dangerColor

  const regionText = loading
    ? '—'
    : !info
      ? '未知'
      : (info.province && info.city && info.province !== info.city
        ? `${info.province} · ${info.city}`
        : (info.region || info.city || info.province || '未知'))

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
        <TileHeader
          icon={<Public />}
          title="公网出口"
          marginBottom={0}
          right={(
            <SoftPill color={headerColor} height={22} title={message || undefined}>
              {headerLabel}
            </SoftPill>
          )}
        />

        <Box sx={{ mt: 0.75, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <InfoRow label="IPv4">
            <Typography component="span" noWrap sx={valueSx}>
              {info?.ipv4 || (loading ? '查询中…' : '未知')}
            </Typography>
          </InfoRow>
          <InfoRow label="地区">
            <Typography component="span" noWrap sx={valueSx}>
              {regionText}
            </Typography>
          </InfoRow>
          <InfoRow label="运营商" divider={false}>
            <SoftPill
              color={carrierColor}
              filled={false}
              height={20}
              fontSize="0.66rem"
              sx={{ borderColor: carrierColor, color: carrierColor }}
            >
              {carrier}
            </SoftPill>
          </InfoRow>

          {message && (
            <Tooltip title={message}>
              <Typography
                component="div"
                noWrap
                sx={{ mt: '2px', fontSize: '0.56rem', lineHeight: 1.2, color: messageColor, minWidth: 0 }}
              >
                {message}
              </Typography>
            </Tooltip>
          )}
        </Box>

        <Box
          display="flex"
          alignItems="center"
          justifyContent="space-between"
          gap={1}
          sx={{ mt: 'auto', pt: '6px', minWidth: 0 }}
        >
          <SoftPill color={footerColor} dot height={22} fontSize="0.64rem" title={message || undefined}>
            {footerLabel}
          </SoftPill>
          <Button
            size="small"
            variant="text"
            color="primary"
            onClick={() => void handleRefresh()}
            disabled={loading || refreshing}
            aria-label="手动刷新公网出口信息"
            sx={{
              minWidth: 0,
              height: 24,
              px: '6px',
              py: 0,
              gap: '4px',
              fontSize: '0.68rem',
              fontWeight: 600,
              lineHeight: 1,
              color: 'primary.main',
              '&:hover': { bgcolor: 'action.hover' },
            }}
          >
            {refreshing
              ? <CircularProgress size={12} thickness={5} sx={{ color: 'primary.main' }} />
              : <Refresh sx={{ fontSize: 14 }} />}
            {refreshing ? '刷新中' : '刷新'}
          </Button>
        </Box>
      </CardContent>
    </Card>
  )
}
