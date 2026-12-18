import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
  useTheme,
} from '@mui/material'
import {
  DevicesOther,
  Lan as LanIcon,
  Refresh,
} from '@mui/icons-material'
import { alpha } from '@mui/material/styles'
import { api } from '../api'
import { useRefreshInterval } from '../contexts/RefreshContext'
import type { DhcpClient } from '../api/types'

const AUTO_REFRESH_MS = 10000
const MONO_FONT = '"Geist Mono", "Cascadia Mono", Consolas, monospace'

const formatUpdatedAt = (value: string | null) => {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleTimeString('zh-CN', { hour12: false })
}

const formatLeaseRemaining = (seconds?: number) => {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return null
  if (seconds <= 0) return '已到期'
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (days > 0) return `${days} 天 ${hours} 小时`
  if (hours > 0) return `${hours} 小时 ${minutes} 分`
  return `${minutes} 分钟`
}

const headCellSx = {
  py: 1.1,
  px: 2.5,
  fontSize: '0.68rem',
  fontWeight: 600,
  color: 'text.secondary',
  whiteSpace: 'nowrap',
  borderBottom: '1px solid',
  borderColor: 'divider',
} as const

const bodyCellSx = {
  py: 1.25,
  px: 2.5,
  fontSize: '0.78rem',
  borderBottom: '1px solid',
  borderColor: 'divider',
  whiteSpace: 'nowrap',
} as const

export default function DhcpClients() {
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const { refreshKey } = useRefreshInterval()
  const [clients, setClients] = useState<DhcpClient[]>([])
  const [updatedAt, setUpdatedAt] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mountedRef = useRef(true)

  const applyResponse = useCallback((response: Awaited<ReturnType<typeof api.getDhcpClients>>) => {
    if (!mountedRef.current) return
    if (response.status === 'ok' && response.data) {
      setClients(response.data.clients || [])
      setUpdatedAt(response.data.updated_at || null)
      setError(null)
    } else {
      setError(response.message || '获取 DHCP 客户端失败')
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    let cancelled = false

    const run = () => {
      api.getDhcpClients()
        .then((response) => {
          if (!cancelled) applyResponse(response)
        })
        .catch((err: unknown) => {
          if (cancelled) return
          setError(err instanceof Error ? err.message : String(err))
        })
        .finally(() => {
          if (!cancelled) setLoading(false)
        })
    }

    run()
    const timer = window.setInterval(run, AUTO_REFRESH_MS)
    return () => {
      cancelled = true
      mountedRef.current = false
      window.clearInterval(timer)
    }
  }, [applyResponse, refreshKey])

  const handleRefresh = async () => {
    if (loading || refreshing) return
    setRefreshing(true)
    try {
      const response = await api.getDhcpClients()
      applyResponse(response)
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : String(err))
      }
    } finally {
      if (mountedRef.current) setRefreshing(false)
    }
  }

  const successColor = isDark ? '#4ADE80' : '#16A34A'
  const mutedColor = theme.palette.text.secondary
  const dividerColor = theme.palette.divider
  const iconBg = isDark ? 'rgba(59,130,246,0.16)' : '#EFF6FF'
  const iconColor = isDark ? '#60A5FA' : '#3B82F6'

  return (
    <Box>
      <Box
        display="flex"
        alignItems={{ xs: 'flex-start', sm: 'center' }}
        justifyContent="space-between"
        flexDirection={{ xs: 'column', sm: 'row' }}
        gap={1.5}
        sx={{ mb: 2.5 }}
      >
        <Box>
          <Typography variant="h5" fontWeight={600} gutterBottom>
            DHCP 客户端
          </Typography>
          <Typography variant="body2" color="text.secondary">
            查看当前通过 DHCP 接入局域网的设备及其分配的 IP、MAC 地址
          </Typography>
        </Box>
        <Button
          variant="outlined"
          size="small"
          onClick={() => void handleRefresh()}
          disabled={loading || refreshing}
          startIcon={
            refreshing
              ? <CircularProgress size={14} thickness={5} sx={{ color: 'primary.main' }} />
              : <Refresh sx={{ fontSize: 16 }} />
          }
          sx={{
            minWidth: 84,
            height: 34,
            borderRadius: '9px',
            px: '12px',
            fontSize: '0.78rem',
            fontWeight: 600,
            borderColor: 'divider',
            color: 'text.primary',
            '&:hover': { borderColor: 'divider', bgcolor: 'action.hover' },
          }}
        >
          {refreshing ? '刷新中' : '刷新'}
        </Button>
      </Box>

      {error && (
        <Alert
          severity="error"
          sx={{ mb: 2, borderRadius: '10px' }}
          action={
            <Button color="inherit" size="small" onClick={() => void handleRefresh()} disabled={refreshing}>
              重试
            </Button>
          }
        >
          {error}
        </Alert>
      )}

      <Card sx={{ overflow: 'hidden' }}>
        <CardContent sx={{ p: '0 !important' }}>
          <Box
            display="flex"
            alignItems="center"
            justifyContent="space-between"
            gap={1}
            sx={{ px: 2.5, py: 1.75, borderBottom: '1px solid', borderColor: 'divider', minWidth: 0 }}
          >
            <Box display="inline-flex" alignItems="center" gap="8px" sx={{ minWidth: 0 }}>
              <Box
                component="span"
                sx={{
                  width: 28,
                  height: 28,
                  borderRadius: '8px',
                  bgcolor: iconBg,
                  color: iconColor,
                  display: 'inline-grid',
                  placeItems: 'center',
                  flex: '0 0 auto',
                }}
              >
                <LanIcon sx={{ fontSize: 16 }} />
              </Box>
              <Typography
                component="div"
                sx={{ fontSize: '0.9rem', fontWeight: 650, letterSpacing: '-0.01em', color: 'text.primary', lineHeight: 1.2 }}
              >
                已接入客户端
              </Typography>
              <Box
                component="span"
                sx={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  height: 21,
                  px: '8px',
                  borderRadius: '999px',
                  border: '1px solid',
                  borderColor: dividerColor,
                  bgcolor: isDark ? 'rgba(255,255,255,0.035)' : '#FAFAFA',
                  fontSize: '0.64rem',
                  fontWeight: 600,
                  color: 'text.secondary',
                  lineHeight: 1,
                  whiteSpace: 'nowrap',
                }}
              >
                {clients.length} 台
              </Box>
            </Box>
            <Typography variant="caption" color="text.secondary" noWrap sx={{ fontSize: '0.68rem' }}>
              更新于 {formatUpdatedAt(updatedAt)}
            </Typography>
          </Box>

          {loading ? (
            <Box display="flex" alignItems="center" justifyContent="center" sx={{ py: 7 }}>
              <CircularProgress size={26} />
            </Box>
          ) : clients.length === 0 ? (
            <Box display="flex" flexDirection="column" alignItems="center" justifyContent="center" sx={{ py: 7, px: 2, textAlign: 'center' }}>
              <Box
                component="span"
                sx={{
                  width: 44,
                  height: 44,
                  borderRadius: '12px',
                  bgcolor: isDark ? 'rgba(255,255,255,0.04)' : '#F4F4F5',
                  color: 'text.disabled',
                  display: 'inline-grid',
                  placeItems: 'center',
                  mb: 1.25,
                }}
              >
                <DevicesOther sx={{ fontSize: 22 }} />
              </Box>
              <Typography sx={{ fontSize: '0.86rem', fontWeight: 600, color: 'text.primary', mb: 0.5 }}>
                暂无 DHCP 客户端
              </Typography>
              <Typography variant="caption" color="text.secondary">
                当前没有检测到通过 DHCP 接入的局域网设备
              </Typography>
            </Box>
          ) : (
            <TableContainer>
              <Table size="small" sx={{ minWidth: 680 }}>
                <TableHead>
                  <TableRow>
                    <TableCell sx={headCellSx}>设备名称</TableCell>
                    <TableCell sx={headCellSx}>IP 地址</TableCell>
                    <TableCell sx={headCellSx}>MAC 地址</TableCell>
                    <TableCell sx={headCellSx}>接入接口</TableCell>
                    <TableCell sx={headCellSx}>来源</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {clients.map((client) => {
                    const leaseRemaining = formatLeaseRemaining(client.lease_remaining_seconds)
                    const isLease = client.source === 'lease'
                    return (
                      <TableRow
                        key={`${client.mac}-${client.ip}`}
                        hover
                        sx={{ '&:last-child td': { borderBottom: 'none' }, '&:hover': { bgcolor: 'action.hover' } }}
                      >
                        <TableCell sx={bodyCellSx}>
                          <Box display="inline-flex" alignItems="center" gap="8px" sx={{ minWidth: 0 }}>
                            <Box
                              component="span"
                              sx={{
                                width: 26,
                                height: 26,
                                borderRadius: '7px',
                                border: '1px solid',
                                borderColor: 'divider',
                                bgcolor: isDark ? 'rgba(255,255,255,0.025)' : '#FAFAFA',
                                color: 'text.secondary',
                                display: 'inline-grid',
                                placeItems: 'center',
                                flex: '0 0 auto',
                              }}
                            >
                              <DevicesOther sx={{ fontSize: 15 }} />
                            </Box>
                            <Typography
                              component="span"
                              sx={{
                                fontSize: '0.8rem',
                                fontWeight: client.hostname ? 600 : 500,
                                color: client.hostname ? 'text.primary' : 'text.secondary',
                                lineHeight: 1.2,
                              }}
                            >
                              {client.hostname || '未知设备'}
                            </Typography>
                          </Box>
                        </TableCell>
                        <TableCell sx={bodyCellSx}>
                          <Box
                            component="span"
                            sx={{
                              fontFamily: MONO_FONT,
                              fontSize: '0.8rem',
                              fontWeight: 650,
                              letterSpacing: '-0.01em',
                              color: 'text.primary',
                            }}
                          >
                            {client.ip}
                          </Box>
                        </TableCell>
                        <TableCell sx={bodyCellSx}>
                          <Box
                            component="span"
                            sx={{
                              fontFamily: MONO_FONT,
                              fontSize: '0.76rem',
                              fontWeight: 500,
                              color: 'text.secondary',
                            }}
                          >
                            {client.mac}
                          </Box>
                        </TableCell>
                        <TableCell sx={bodyCellSx}>
                          {client.interface ? (
                            <Box
                              component="span"
                              sx={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                height: 21,
                                px: '7px',
                                borderRadius: '6px',
                                border: '1px solid',
                                borderColor: dividerColor,
                                bgcolor: isDark ? 'rgba(255,255,255,0.035)' : '#FAFAFA',
                                fontFamily: MONO_FONT,
                                fontSize: '0.68rem',
                                fontWeight: 550,
                                color: 'text.secondary',
                                lineHeight: 1,
                              }}
                            >
                              {client.interface}
                            </Box>
                          ) : (
                            <Typography component="span" sx={{ fontSize: '0.74rem', color: 'text.disabled' }}>—</Typography>
                          )}
                        </TableCell>
                        <TableCell sx={bodyCellSx}>
                          <Box display="inline-flex" alignItems="center" gap="6px">
                            <Box
                              component="span"
                              sx={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                height: 21,
                                px: '7px',
                                borderRadius: '999px',
                                border: '1px solid',
                                borderColor: isLease ? alpha(successColor, 0.3) : dividerColor,
                                bgcolor: isLease
                                  ? alpha(successColor, 0.1)
                                  : (isDark ? 'rgba(255,255,255,0.035)' : '#FAFAFA'),
                                color: isLease ? successColor : mutedColor,
                                fontSize: '0.62rem',
                                fontWeight: 600,
                                lineHeight: 1,
                                whiteSpace: 'nowrap',
                              }}
                            >
                              <Box component="span" sx={{ width: 5, height: 5, borderRadius: '50%', bgcolor: 'currentColor' }} />
                              {isLease ? 'DHCP 租约' : 'ARP 邻居'}
                            </Box>
                            {leaseRemaining && (
                              <Typography component="span" sx={{ fontSize: '0.66rem', color: 'text.secondary', whiteSpace: 'nowrap' }}>
                                剩余 {leaseRemaining}
                              </Typography>
                            )}
                          </Box>
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </CardContent>
      </Card>

      <Typography variant="caption" color="text.disabled" sx={{ display: 'block', mt: 1.25, fontSize: '0.66rem', lineHeight: 1.5 }}>
        数据来源：DHCP 租约文件（dnsmasq / udhcpd）与 ARP 邻居表合并；优先保留租约中的主机名与剩余时间，仅显示局域网接口客户端。
      </Typography>
    </Box>
  )
}
