import { useCallback, useEffect, useRef, useState } from 'react'
import { Box, Card, CardContent, CircularProgress, IconButton, Tooltip, Typography, useTheme } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { Public, Refresh } from '@mui/icons-material'
import { api } from '@/api'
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

/**
 * 公网出口 IP 信息卡片（独立网格卡片）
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

  const primaryColor = theme.palette.text.primary
  const mutedColor = theme.palette.text.secondary
  const dividerColor = theme.palette.divider
  const carrier: PublicIpCarrier = info?.carrier ?? '未知'
  const carrierAccent = CARRIER_ACCENTS[carrier] ?? CARRIER_ACCENTS.未知
  const carrierColor = isDark ? carrierAccent.dark : carrierAccent.light
  const showStale = Boolean(info) && (Boolean(info?.stale) || Boolean(message))
  const dangerColor = isDark ? '#F87171' : '#DC2626'
  const warnColor = isDark ? '#FBBF24' : '#F59E0B'
  const successColor = isDark ? '#4ADE80' : '#16A34A'
  const messageColor = info ? warnColor : dangerColor

  const relative = info ? formatRelativeTime(info.updated_at, nowMs) : ''
  const footerDotColor = loading ? mutedColor : !info ? dangerColor : showStale ? warnColor : successColor
  const footerText = loading
    ? '查询中'
    : !info
      ? '尚未更新'
      : showStale
        ? `旧缓存 · ${relative}`
        : relative
  const footerTitle = message || (info ? `最近更新：${relative}` : '尚未成功获取公网出口信息')
  const ipText = loading ? '查询中…' : (info?.ipv4 || '未知')
  const regionText = loading
    ? '—'
    : !info
      ? '未知'
      : (info.province && info.city && info.province !== info.city
        ? `${info.province} · ${info.city}`
        : (info.region || info.city || info.province || '未知'))
  const carrierText = loading ? '—' : carrier

  return (
    <Card
      sx={{
        height: '100%',
        minHeight: 0,
        overflow: 'hidden',
        border: '1px solid',
        borderColor: isDark ? 'rgba(96,165,250,0.24)' : '#D8E6FF',
      }}
    >
      <CardContent
        sx={{
          height: '100%',
          minHeight: 0,
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          p: '12px 12px !important',
        }}
      >
        {/* 顶部：蓝色图标 + IP信息 + 右侧方形刷新按钮 */}
        <Box
          display="flex"
          alignItems="center"
          justifyContent="space-between"
          gap="8px"
          sx={{ minWidth: 0, flex: '0 0 auto' }}
        >
          <Box display="inline-flex" alignItems="center" gap="8px" sx={{ minWidth: 0 }}>
            <Box
              component="span"
              sx={{
                width: 24,
                height: 24,
                borderRadius: '7px',
                bgcolor: isDark ? 'rgba(59,130,246,0.16)' : '#EFF6FF',
                color: isDark ? '#60A5FA' : '#3B82F6',
                display: 'inline-grid',
                placeItems: 'center',
                flex: '0 0 auto',
              }}
            >
              <Public sx={{ fontSize: 14 }} />
            </Box>
            <Typography
              component="div"
              sx={{
                fontSize: '0.78rem',
                fontWeight: 650,
                letterSpacing: '-0.01em',
                color: primaryColor,
                lineHeight: 1.2,
                whiteSpace: 'nowrap',
              }}
            >
              IP信息
            </Typography>
          </Box>
          <IconButton
            size="small"
            aria-label="手动刷新公网出口信息"
            onClick={() => void handleRefresh()}
            disabled={loading || refreshing}
            sx={{
              width: 22,
              height: 22,
              p: 0,
              borderRadius: '7px',
              border: '1px solid',
              borderColor: dividerColor,
              color: 'text.secondary',
              flex: '0 0 auto',
              '&:hover': { bgcolor: 'action.hover' },
              '&.Mui-disabled': { color: 'text.disabled' },
            }}
          >
            {refreshing
              ? <CircularProgress size={12} thickness={5} sx={{ color: 'primary.main' }} />
              : <Refresh sx={{ fontSize: 14 }} />}
          </IconButton>
        </Box>

        {/* IPv4 数值 + 地区与运营商标签（整体缩小以适配 2 列窄卡） */}
        <Box sx={{ mt: '4px', minWidth: 0, flex: '0 0 auto' }}>
          <Typography component="div" sx={{ fontSize: '0.58rem', color: 'text.secondary', lineHeight: 1.1 }}>
            IPv4
          </Typography>
          <Typography
            component="div"
            noWrap
            title={info?.ipv4 || undefined}
            sx={{
              mt: '1px',
              fontFamily: '"Geist Mono", "Cascadia Mono", Consolas, monospace',
              fontSize: '0.86rem',
              fontWeight: 700,
              letterSpacing: '-0.03em',
              color: info?.ipv4 ? primaryColor : mutedColor,
              lineHeight: 1.12,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {ipText}
          </Typography>
          <Box display="flex" alignItems="center" gap="3px" sx={{ mt: '4px', minWidth: 0 }}>
            <Typography
              component="span"
              noWrap
              sx={{ fontSize: '0.66rem', fontWeight: 550, color: 'text.primary', lineHeight: 1.1, minWidth: 0 }}
            >
              {regionText}
            </Typography>
            <Box
              component="span"
              sx={{ width: 3, height: 3, borderRadius: '50%', bgcolor: 'text.disabled', flex: '0 0 auto' }}
            />
            <Box
              component="span"
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '3px',
                height: 17,
                px: '5px',
                borderRadius: '6px',
                bgcolor: alpha(carrierColor, isDark ? 0.18 : 0.12),
                color: carrierColor,
                fontSize: '0.6rem',
                fontWeight: 650,
                lineHeight: 1,
                whiteSpace: 'nowrap',
                flex: '0 0 auto',
              }}
            >
              <Box
                component="span"
                sx={{ width: 5, height: 5, borderRadius: '50%', bgcolor: 'currentColor', flex: '0 0 auto' }}
              />
              {carrierText}
            </Box>
          </Box>
          {message && (
            <Tooltip title={message}>
              <Typography
                component="div"
                noWrap
                sx={{ mt: '3px', fontSize: '0.56rem', lineHeight: 1.15, color: messageColor, minWidth: 0 }}
              >
                {message}
              </Typography>
            </Tooltip>
          )}
        </Box>

        {/* 底部虚线分隔：更新时间 + 自动更新周期 */}
        <Box
          sx={{
            mt: 'auto',
            pt: '4px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '3px',
            minWidth: 0,
            borderTop: '1px dashed',
            borderColor: dividerColor,
          }}
        >
          <Box display="inline-flex" alignItems="center" gap="3px" title={footerTitle} sx={{ minWidth: 0 }}>
            <Box
              component="span"
              sx={{ width: 5, height: 5, borderRadius: '50%', bgcolor: footerDotColor, flex: '0 0 auto' }}
            />
            <Typography
              component="span"
              noWrap
              sx={{ fontSize: '0.54rem', color: 'text.secondary', lineHeight: 1, minWidth: 0 }}
            >
              {footerText}
            </Typography>
          </Box>
          <Typography
            component="span"
            noWrap
            sx={{ fontSize: '0.52rem', color: 'text.secondary', lineHeight: 1, flex: '0 0 auto', whiteSpace: 'nowrap' }}
          >
            1小时自动更新
          </Typography>
        </Box>
      </CardContent>
    </Card>
  )
}
