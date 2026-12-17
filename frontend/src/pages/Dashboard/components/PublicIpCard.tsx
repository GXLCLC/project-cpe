import { useCallback, useEffect, useRef, useState } from 'react'
import { Box, Button, CircularProgress, Tooltip, Typography, useTheme } from '@mui/material'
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

function IpField({
  label,
  value,
  mono = false,
  strong = false,
}: {
  label: string
  value: string
  mono?: boolean
  strong?: boolean
}) {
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
          fontWeight: strong ? 650 : 600,
          color: strong ? 'text.primary' : 'text.secondary',
          fontVariantNumeric: 'tabular-nums',
          fontFamily: mono ? '"Geist Mono", "Cascadia Mono", Consolas, monospace' : 'inherit',
        }}
      >
        {value}
      </Box>
    </Box>
  )
}

/**
 * 公网出口信息卡片（嵌入联通 Hero 中，占用原 SIM 卡信息位置）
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
  const statusColor = loading
    ? mutedColor
    : !info
      ? (isDark ? '#F87171' : '#DC2626')
      : showStale
        ? (isDark ? '#FBBF24' : '#D97706')
        : (isDark ? '#4ADE80' : '#16A34A')
  const statusLabel = loading
    ? '查询中'
    : !info
      ? '暂不可用'
      : showStale
        ? '旧缓存'
        : '已更新'
  const messageColor = info ? (isDark ? '#FBBF24' : '#D97706') : (isDark ? '#F87171' : '#DC2626')
  const updatedLabel = info
    ? `更新于 ${formatRelativeTime(info.updated_at, nowMs)}`
    : (loading ? '正在读取…' : '尚未更新')

  return (
    <Box
      sx={{
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: '10px',
        bgcolor: isDark ? 'rgba(255,255,255,0.025)' : '#FAFAFA',
        p: '8px 11px',
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
        minWidth: 0,
      }}
    >
      <Box display="flex" alignItems="center" gap="5px" sx={{ minWidth: 0 }}>
        <Public sx={{ fontSize: 13, color: mutedColor, flex: '0 0 auto' }} />
        <Typography
          component="span"
          sx={{ fontSize: '0.6rem', fontWeight: 600, color: mutedColor, lineHeight: 1, whiteSpace: 'nowrap' }}
        >
          公网出口信息
        </Typography>
        <Box sx={{ ml: 'auto', display: 'inline-flex', alignItems: 'center', gap: '5px', flex: '0 0 auto' }}>
          <Box
            component="span"
            title={message || undefined}
            sx={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              height: 18,
              px: '7px',
              borderRadius: '999px',
              border: '1px solid',
              borderColor: alpha(statusColor, 0.34),
              bgcolor: alpha(statusColor, 0.08),
              color: statusColor,
              fontSize: '0.55rem',
              fontWeight: 600,
              lineHeight: 1,
              whiteSpace: 'nowrap',
            }}
          >
            <Box
              component="span"
              sx={{ width: 5, height: 5, borderRadius: '50%', bgcolor: 'currentColor', flex: '0 0 auto' }}
            />
            {statusLabel}
          </Box>
          <Button
            size="small"
            variant="text"
            color="inherit"
            onClick={() => void handleRefresh()}
            disabled={loading || refreshing}
            aria-label="手动刷新公网出口信息"
            sx={{
              minWidth: 0,
              height: 20,
              px: '5px',
              py: 0,
              gap: '3px',
              fontSize: '0.58rem',
              lineHeight: 1,
              color: 'text.secondary',
              '&:hover': { bgcolor: alpha(mutedColor, 0.08) },
            }}
          >
            {refreshing ? <CircularProgress size={11} thickness={5} sx={{ color: 'text.secondary' }} /> : <Refresh sx={{ fontSize: 12 }} />}
            {refreshing ? '刷新中' : '刷新'}
          </Button>
        </Box>
      </Box>

      <Box display="flex" alignItems="center" gap="12px" sx={{ minWidth: 0, flexWrap: 'wrap', rowGap: '4px' }}>
        <IpField label="IPv4" value={info?.ipv4 || (loading ? '查询中…' : '未知')} mono strong />
        <IpField label="地区" value={info?.region || info?.city || (loading ? '—' : '未知')} strong />
        <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: '5px', whiteSpace: 'nowrap' }}>
          <Box component="em" sx={{ fontStyle: 'normal', fontSize: '0.58rem', color: 'text.secondary' }}>
            运营商
          </Box>
          <Box
            component="span"
            sx={{
              display: 'inline-flex',
              alignItems: 'center',
              height: 20,
              px: '7px',
              borderRadius: '999px',
              border: '1px solid',
              borderColor: alpha(carrierColor, 0.3),
              bgcolor: alpha(carrierColor, 0.08),
              color: carrierColor,
              fontSize: '0.62rem',
              fontWeight: 650,
              lineHeight: 1,
              whiteSpace: 'nowrap',
            }}
          >
            {carrier}
          </Box>
        </Box>
        <Typography
          component="span"
          noWrap
          sx={{
            ml: 'auto',
            fontSize: '0.58rem',
            color: message ? messageColor : 'text.secondary',
            fontVariantNumeric: 'tabular-nums',
            whiteSpace: 'nowrap',
          }}
        >
          {updatedLabel}
        </Typography>
      </Box>

      {message && (
        <Tooltip title={message}>
          <Typography
            component="div"
            noWrap
            sx={{ fontSize: '0.56rem', lineHeight: 1.25, color: messageColor, minWidth: 0 }}
          >
            {message}
          </Typography>
        </Tooltip>
      )}
    </Box>
  )
}
