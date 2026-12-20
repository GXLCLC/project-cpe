import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
  Typography,
  useTheme,
} from '@mui/material'
import { Check, DeleteSweep, Edit, PieChartOutline } from '@mui/icons-material'
import { api } from '@/api'
import type { TrafficStatsInfo } from '@/api/types'
import { useRefreshInterval } from '@/contexts/RefreshContext'
import { formatBytes } from '../utils'
import { SoftPill, TileIcon } from './bento'

// 流量统计卡片轮询间隔（后端每 5 秒采样一次）
const TRAFFIC_POLL_MS = 5000
const QUOTA_PRESETS: Array<{ value: number; unit: QuotaUnit }> = [
  { value: 5, unit: 'GB' },
  { value: 10, unit: 'GB' },
  { value: 20, unit: 'GB' },
  { value: 50, unit: 'GB' },
  { value: 100, unit: 'GB' },
  { value: 200, unit: 'GB' },
  { value: 500, unit: 'GB' },
  { value: 1, unit: 'TB' },
]
const QUOTA_UNITS: Array<{ unit: 'MB' | 'GB' | 'TB'; label: string; factor: number }> = [
  { unit: 'MB', label: 'MB', factor: 1024 * 1024 },
  { unit: 'GB', label: 'GB', factor: 1024 ** 3 },
  { unit: 'TB', label: 'TB', factor: 1024 ** 4 },
]
const MIN_QUOTA_BYTES = 1024 * 1024
// 上限 1024 TB（= 1 << 50 字节；JS 位运算为 32 位，改用幂运算避免回绕）
const MAX_QUOTA_BYTES = 1024 ** 5

type QuotaUnit = 'MB' | 'GB' | 'TB'

const formatPercent = (value: number) => {
  if (!Number.isFinite(value)) return '0'
  if (value >= 99.95) return '100'
  if (value > 0 && value < 0.01) return '<0.01'
  return value.toFixed(2).replace(/\.?0+$/, '')
}

// 选择展示额度最合适的单位：1 TB 及以上用 TB，1 GB 及以上用 GB，否则 MB
const pickUnit = (quotaBytes: number): QuotaUnit => {
  if (quotaBytes >= 1024 ** 4) return 'TB'
  if (quotaBytes >= 1024 ** 3) return 'GB'
  return 'MB'
}

const formatQuotaInput = (quotaBytes: number, unit: QuotaUnit) => {
  const spec = QUOTA_UNITS.find((item) => item.unit === unit) ?? QUOTA_UNITS[1]
  const value = quotaBytes / spec.factor
  return String(Number(value.toFixed(value >= 100 ? 0 : 2)))
}

const RING_RADIUS = 42
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS

function UsageRing({
  usedPercent,
  usedColor,
  trackColor,
  label,
  sublabel,
  labelColor,
  sublabelColor,
}: {
  usedPercent: number
  usedColor: string
  trackColor: string
  label: string
  sublabel: string
  labelColor: string
  sublabelColor: string
}) {
  const percent = Math.min(100, Math.max(0, Number.isFinite(usedPercent) ? usedPercent : 0))
  const dash = (percent / 100) * RING_CIRCUMFERENCE

  return (
    <Box sx={{ position: 'relative', width: 124, height: 124, flex: '0 0 auto' }}>
      <svg viewBox="0 0 100 100" style={{ display: 'block', width: '100%', height: '100%' }}>
        <circle
          cx="50"
          cy="50"
          r={RING_RADIUS}
          fill="none"
          stroke={trackColor}
          strokeWidth="10"
        />
        {percent > 0 && (
          <circle
            cx="50"
            cy="50"
            r={RING_RADIUS}
            fill="none"
            stroke={usedColor}
            strokeWidth="10"
            strokeLinecap="round"
            strokeDasharray={`${dash} ${RING_CIRCUMFERENCE - dash}`}
            transform="rotate(-90 50 50)"
            style={{ transition: 'stroke-dasharray 400ms ease, stroke 200ms ease' }}
          />
        )}
      </svg>
      <Box
        sx={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          pointerEvents: 'none',
        }}
      >
        <Typography
          component="div"
          sx={{
            fontSize: '1.12rem',
            fontWeight: 700,
            letterSpacing: '-0.02em',
            color: labelColor,
            lineHeight: 1.1,
            fontVariantNumeric: 'tabular-nums',
            whiteSpace: 'nowrap',
          }}
        >
          {label}
        </Typography>
        <Typography
          component="div"
          sx={{ mt: '2px', fontSize: '0.58rem', color: sublabelColor, lineHeight: 1.1, whiteSpace: 'nowrap' }}
        >
          {sublabel}
        </Typography>
      </Box>
    </Box>
  )
}

function LegendRow({
  color,
  label,
  value,
  sub,
  valueColor,
}: {
  color?: string
  label: string
  value: string
  sub?: string
  valueColor?: string
}) {
  return (
    <Box display="flex" alignItems="center" justifyContent="space-between" gap="6px" sx={{ minWidth: 0 }}>
      <Box display="inline-flex" alignItems="center" gap="5px" sx={{ minWidth: 0 }}>
        {color && (
          <Box
            component="span"
            sx={{ width: 7, height: 7, borderRadius: '2px', bgcolor: color, flex: '0 0 auto' }}
          />
        )}
        <Typography component="span" sx={{ fontSize: '0.66rem', color: 'text.secondary', lineHeight: 1.1, whiteSpace: 'nowrap' }}>
          {label}
        </Typography>
      </Box>
      <Box display="inline-flex" alignItems="baseline" gap="4px" sx={{ minWidth: 0 }}>
        <Typography
          component="span"
          noWrap
          title={value}
          sx={{
            fontSize: '0.76rem',
            fontWeight: 650,
            color: valueColor ?? 'text.primary',
            fontVariantNumeric: 'tabular-nums',
            lineHeight: 1.1,
            whiteSpace: 'nowrap',
          }}
        >
          {value}
        </Typography>
        {sub && (
          <Typography
            component="span"
            sx={{ fontSize: '0.6rem', color: 'text.secondary', fontVariantNumeric: 'tabular-nums', lineHeight: 1.1, whiteSpace: 'nowrap' }}
          >
            {sub}
          </Typography>
        )}
      </Box>
    </Box>
  )
}

/**
 * 流量统计卡片（仅统计 sipa_eth0 接口，数据由后端持久化）
 *
 * - 环形饼图展示「已用 / 剩余」占比（按用户设定的额度计算）
 * - 支持手动设置额度（预设或自定义 + 单位）与手动清空累计流量（保留额度）
 */
export function TrafficStats() {
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const { refreshKey } = useRefreshInterval()
  const [stats, setStats] = useState<TrafficStatsInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [quotaDialogOpen, setQuotaDialogOpen] = useState(false)
  const [quotaInput, setQuotaInput] = useState('10')
  const [quotaUnit, setQuotaUnit] = useState<QuotaUnit>('GB')
  const [quotaError, setQuotaError] = useState<string | null>(null)
  const [savingQuota, setSavingQuota] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [clearDialogOpen, setClearDialogOpen] = useState(false)
  const [clearError, setClearError] = useState<string | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)
  const mountedRef = useRef(true)

  useEffect(() => {
    let cancelled = false
    mountedRef.current = true

    const load = async (silent: boolean) => {
      try {
        const response = await api.getTrafficStats()
        if (cancelled) return
        if (response.status === 'ok' && response.data) {
          setStats(response.data)
          setError(null)
        } else if (!silent) {
          setError(response.message || '流量统计暂不可用')
        }
      } catch (err) {
        if (cancelled) return
        if (!silent) setError(err instanceof Error ? err.message : String(err))
      } finally {
        if (!cancelled && !silent) setLoading(false)
      }
    }

    void load(false)
    const timer = window.setInterval(() => {
      void load(true)
    }, TRAFFIC_POLL_MS)
    return () => {
      cancelled = true
      mountedRef.current = false
      window.clearInterval(timer)
    }
  }, [refreshKey, reloadNonce])

  const openQuotaDialog = useCallback(() => {
    if (stats) {
      const unit = pickUnit(stats.quota_bytes)
      setQuotaUnit(unit)
      setQuotaInput(formatQuotaInput(stats.quota_bytes, unit))
    } else {
      setQuotaUnit('GB')
      setQuotaInput('10')
    }
    setQuotaError(null)
    setQuotaDialogOpen(true)
  }, [stats])

  const handleSaveQuota = useCallback(async () => {
    const numeric = Number(quotaInput)
    if (!quotaInput.trim() || !Number.isFinite(numeric) || numeric <= 0) {
      setQuotaError('请输入大于 0 的额度数值')
      return
    }
    const factor = QUOTA_UNITS.find((item) => item.unit === quotaUnit)?.factor ?? 1024 ** 3
    const quotaBytes = Math.round(numeric * factor)
    if (quotaBytes < MIN_QUOTA_BYTES) {
      setQuotaError('额度不能小于 1 MB')
      return
    }
    if (quotaBytes > MAX_QUOTA_BYTES) {
      setQuotaError('额度不能超过 1024 TB')
      return
    }
    setSavingQuota(true)
    setQuotaError(null)
    try {
      const response = await api.setTrafficQuota(quotaBytes)
      if (!mountedRef.current) return
      if (response.status === 'ok' && response.data) {
        setStats(response.data)
        setError(null)
        setQuotaDialogOpen(false)
      } else {
        setQuotaError(response.message || '保存额度失败')
      }
    } catch (err) {
      if (!mountedRef.current) return
      setQuotaError(err instanceof Error ? err.message : String(err))
    } finally {
      if (mountedRef.current) setSavingQuota(false)
    }
  }, [quotaInput, quotaUnit])

  const openClearDialog = useCallback(() => {
    if (clearing) return
    setClearError(null)
    setClearDialogOpen(true)
  }, [clearing])

  const handleClear = useCallback(async () => {
    if (clearing) return
    setClearing(true)
    setClearError(null)
    try {
      const response = await api.clearTrafficStats()
      if (!mountedRef.current) return
      if (response.status === 'ok' && response.data) {
        setStats(response.data)
        setError(null)
        setClearDialogOpen(false)
      } else {
        setClearError(response.message || '清空流量统计失败')
      }
    } catch (err) {
      if (!mountedRef.current) return
      setClearError(err instanceof Error ? err.message : String(err))
    } finally {
      if (mountedRef.current) setClearing(false)
    }
  }, [clearing])

  const colors = useMemo(() => {
    const used = isDark ? '#60A5FA' : '#2563EB'
    const remaining = isDark ? '#34D399' : '#10B981'
    return {
      used,
      remaining,
      track: isDark ? '#27272A' : '#F4F4F5',
      danger: isDark ? '#F87171' : '#DC2626',
      warning: isDark ? '#FBBF24' : '#F59E0B',
    }
  }, [isDark])

  const usedPercent = stats?.used_percent ?? 0
  const remainingPercent = stats?.remaining_percent ?? 0
  const overQuota = Boolean(stats?.over_quota)
  const warning = !overQuota && usedPercent >= 80
  const ringColor = overQuota ? colors.danger : warning ? colors.warning : colors.used
  const quotaLabel = stats ? formatBytes(stats.quota_bytes) : '-'
  const usedLabel = stats ? formatBytes(stats.used_bytes) : '-'
  const remainingLabel = stats ? formatBytes(stats.remaining_bytes) : '-'
  const quotaHint = stats
    ? `${stats.interface} · 每 ${stats.sampling_interval_secs} 秒采样`
    : 'sipa_eth0'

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
        {/* 标题区：图标 + 标题 / 副标题，操作按钮单独一行避免窄卡下与标题挤在一起 */}
        <Box sx={{ flex: '0 0 auto', minWidth: 0 }}>
          <Box display="flex" alignItems="center" gap="5px" sx={{ minWidth: 0 }}>
            <TileIcon size={26}><PieChartOutline /></TileIcon>
            <Box sx={{ minWidth: 0 }}>
              <Typography
                component="div"
                sx={{
                  fontSize: '0.86rem',
                  fontWeight: 650,
                  letterSpacing: '-0.015em',
                  color: 'text.primary',
                  lineHeight: 1.15,
                  whiteSpace: 'nowrap',
                }}
              >
                流量统计
              </Typography>
              <Typography
                component="div"
                noWrap
                sx={{ mt: '1px', fontSize: '0.58rem', color: 'text.secondary', lineHeight: 1.2, whiteSpace: 'nowrap' }}
              >
                {quotaHint}
              </Typography>
            </Box>
          </Box>
          <Box display="flex" alignItems="center" gap="5px" sx={{ mt: '6px', minWidth: 0 }}>
            <Button
              size="small"
              variant="outlined"
              aria-label="设置流量额度"
              onClick={openQuotaDialog}
              sx={{
                flex: '1 1 0',
                minWidth: 0,
                height: 25,
                py: 0,
                px: '6px',
                borderRadius: '7px',
                fontSize: '0.62rem',
                fontWeight: 600,
                lineHeight: 1,
                letterSpacing: 0,
                color: 'text.primary',
                borderColor: 'divider',
                whiteSpace: 'nowrap',
                '& .MuiButton-startIcon': { m: 0, mr: '3px' },
                '& .MuiSvgIcon-root': { fontSize: 13 },
              }}
            >
              <Edit sx={{ fontSize: 13 }} />
              额度
            </Button>
            <Button
              size="small"
              variant="outlined"
              aria-label="清空流量统计"
              onClick={openClearDialog}
              disabled={clearing || !stats}
              sx={{
                flex: '1 1 0',
                minWidth: 0,
                height: 25,
                py: 0,
                px: '6px',
                borderRadius: '7px',
                fontSize: '0.62rem',
                fontWeight: 600,
                lineHeight: 1,
                letterSpacing: 0,
                color: clearing ? 'text.disabled' : 'text.secondary',
                borderColor: 'divider',
                whiteSpace: 'nowrap',
                '& .MuiButton-startIcon': { m: 0, mr: '3px' },
                '& .MuiSvgIcon-root': { fontSize: 13 },
              }}
            >
              {clearing
                ? <CircularProgress size={12} sx={{ mr: '3px' }} />
                : <DeleteSweep sx={{ fontSize: 13 }} />}
              清空
            </Button>
          </Box>
        </Box>

        {/* 主体：环形饼图 + 右侧数值明细 */}
        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            mt: 1,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            gap: '8px',
            minWidth: 0,
          }}
        >
          {loading ? (
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 1 }}>
              <CircularProgress size={22} />
            </Box>
          ) : stats ? (
            <>
              <Box display="flex" alignItems="center" justifyContent="center" sx={{ minWidth: 0 }}>
                <UsageRing
                  usedPercent={usedPercent}
                  usedColor={ringColor}
                  trackColor={colors.track}
                  label={`${formatPercent(usedPercent)}%`}
                  sublabel={overQuota ? '已超额度' : '已用额度占比'}
                  labelColor={overQuota ? colors.danger : 'text.primary'}
                  sublabelColor="text.secondary"
                />
              </Box>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: '5px', minWidth: 0 }}>
                <LegendRow
                  color={ringColor}
                  label="已用"
                  value={usedLabel}
                  sub={`${formatPercent(usedPercent)}%`}
                  valueColor={overQuota ? colors.danger : 'text.primary'}
                />
                <LegendRow
                  color={colors.remaining}
                  label="剩余"
                  value={remainingLabel}
                  sub={`${formatPercent(remainingPercent)}%`}
                />
                <Box
                  display="flex"
                  alignItems="center"
                  justifyContent="space-between"
                  gap="6px"
                  sx={{ pt: '5px', borderTop: '1px dashed', borderColor: 'divider', minWidth: 0 }}
                >
                  <Typography component="span" sx={{ fontSize: '0.64rem', color: 'text.secondary', lineHeight: 1.1, whiteSpace: 'nowrap' }}>
                    流量额度
                  </Typography>
                  <Typography
                    component="span"
                    noWrap
                    title={stats ? `${quotaLabel}（${stats.quota_bytes.toLocaleString()} 字节）` : undefined}
                    sx={{
                      fontSize: '0.76rem',
                      fontWeight: 650,
                      color: 'text.primary',
                      fontVariantNumeric: 'tabular-nums',
                      lineHeight: 1.1,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {quotaLabel}
                  </Typography>
                </Box>
              </Box>
            </>
          ) : (
            <Box
              sx={{
                flex: 1,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                textAlign: 'center',
                minWidth: 0,
              }}
            >
              <Typography variant="body2" color="text.secondary">
                {error || '流量统计暂不可用'}
              </Typography>
              <Button
                size="small"
                onClick={() => {
                  setLoading(true)
                  setReloadNonce((value) => value + 1)
                }}
                sx={{ fontSize: '0.68rem' }}
              >
                重试
              </Button>
            </Box>
          )}
        </Box>

        {/* 底部：累计上下行 + 超额提示（空间紧张时省略） */}
        <Box
          sx={{
            mt: '6px',
            pt: '6px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '6px',
            borderTop: '1px solid',
            borderColor: 'divider',
            flex: '0 0 auto',
            minWidth: 0,
          }}
        >
          {overQuota ? (
            <SoftPill color={colors.danger} dot height={18} fontSize="0.58rem" sx={{ px: '6px', gap: '3px' }}>
              已超出额度 {formatBytes(stats?.over_bytes ?? 0)}
            </SoftPill>
          ) : (
            <Typography component="span" noWrap sx={{ fontSize: '0.6rem', color: 'text.secondary', lineHeight: 1.1, minWidth: 0 }}>
              下行 {stats ? formatBytes(stats.rx_bytes) : '-'} · 上行 {stats ? formatBytes(stats.tx_bytes) : '-'}
            </Typography>
          )}
          {error && stats && (
            <Typography component="span" noWrap title={error} sx={{ fontSize: '0.56rem', color: colors.warning, lineHeight: 1.1, flex: '0 0 auto' }}>
              刷新失败
            </Typography>
          )}
        </Box>
      </CardContent>

      {/* 设置额度对话框 */}
      <Dialog open={quotaDialogOpen} onClose={() => { if (!savingQuota) setQuotaDialogOpen(false) }} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontSize: '1rem', fontWeight: 650, pb: 0.5 }}>设置流量额度</DialogTitle>
        <DialogContent sx={{ pt: '6px !important' }}>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
            仅统计 sipa_eth0 接口流量；额度用于计算已用 / 剩余占比，清空数据不会重置额度。
          </Typography>
          <Box display="flex" alignItems="center" gap="6px" sx={{ mb: 1.5 }}>
            <TextField
              autoFocus
              size="small"
              label="额度"
              value={quotaInput}
              error={Boolean(quotaError)}
              onChange={(event) => {
                setQuotaInput(event.target.value)
                setQuotaError(null)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  void handleSaveQuota()
                }
              }}
              sx={{ flex: 1, minWidth: 0 }}
              slotProps={{ htmlInput: { inputMode: 'decimal', 'aria-label': '流量额度数值' } }}
            />
            <Box
              role="radiogroup"
              aria-label="流量额度单位"
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                height: 40,
                p: '3px',
                borderRadius: '8px',
                border: '1px solid',
                borderColor: 'divider',
                gap: '2px',
                flex: '0 0 auto',
              }}
            >
              {QUOTA_UNITS.map((unit) => {
                const active = quotaUnit === unit.unit
                return (
                  <Button
                    key={unit.unit}
                    size="small"
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      setQuotaUnit(unit.unit)
                      setQuotaError(null)
                    }}
                    sx={{
                      minWidth: 0,
                      height: 30,
                      px: '8px',
                      fontSize: '0.68rem',
                      fontWeight: active ? 650 : 500,
                      lineHeight: 1,
                      borderRadius: '6px',
                      textTransform: 'none',
                      color: active ? 'primary.contrastText' : 'text.secondary',
                      bgcolor: active ? 'primary.main' : 'transparent',
                      '&:hover': { bgcolor: active ? 'primary.main' : 'action.hover' },
                    }}
                  >
                    {unit.label}
                  </Button>
                )
              })}
            </Box>
          </Box>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: '5px' }}>
            {QUOTA_PRESETS.map((preset) => {
              const presetFactor = QUOTA_UNITS.find((item) => item.unit === quotaUnit)?.factor ?? 1024 ** 3
              const presetBytes = preset.value * (QUOTA_UNITS.find((item) => item.unit === preset.unit)?.factor ?? 1024 ** 3)
              const active = Math.abs(Number(quotaInput) * presetFactor - presetBytes) < 1
              return (
                <Button
                  key={`${preset.value}-${preset.unit}`}
                  size="small"
                  variant={active ? 'contained' : 'outlined'}
                  onClick={() => {
                    setQuotaInput(String(preset.value))
                    setQuotaUnit(preset.unit)
                    setQuotaError(null)
                  }}
                  sx={{
                    minWidth: 0,
                    height: 24,
                    px: '8px',
                    fontSize: '0.64rem',
                    lineHeight: 1,
                    borderRadius: '999px',
                    textTransform: 'none',
                  }}
                >
                  {preset.value} {preset.unit}
                </Button>
              )
            })}
          </Box>
          {quotaError && (
            <Typography color="error" sx={{ mt: 1, fontSize: '0.72rem' }}>
              {quotaError}
            </Typography>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button size="small" onClick={() => setQuotaDialogOpen(false)} disabled={savingQuota}>
            取消
          </Button>
          <Button
            size="small"
            variant="contained"
            onClick={() => void handleSaveQuota()}
            disabled={savingQuota}
            startIcon={savingQuota ? <CircularProgress size={13} color="inherit" /> : <Check sx={{ fontSize: 16 }} />}
          >
            保存
          </Button>
        </DialogActions>
      </Dialog>

      {/* 清空流量统计二次确认对话框 */}
      <Dialog
        open={clearDialogOpen}
        onClose={() => { if (!clearing) setClearDialogOpen(false) }}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle sx={{ fontSize: '1rem', fontWeight: 650, pb: 0.5 }}>确认清空流量统计？</DialogTitle>
        <DialogContent sx={{ pt: '6px !important' }}>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.5 }}>
            将清零当前累计的 sipa_eth0 上下行流量（下行 {stats ? formatBytes(stats.rx_bytes) : '-'} · 上行 {stats ? formatBytes(stats.tx_bytes) : '-'}），
            已设置的流量额度 {quotaLabel} 保持不变。清空后无法恢复。
          </Typography>
          {clearError && (
            <Typography color="error" sx={{ mt: 1, fontSize: '0.72rem' }}>
              {clearError}
            </Typography>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button size="small" onClick={() => setClearDialogOpen(false)} disabled={clearing}>
            取消
          </Button>
          <Button
            size="small"
            variant="contained"
            color="error"
            onClick={() => void handleClear()}
            disabled={clearing}
            startIcon={clearing ? <CircularProgress size={13} color="inherit" /> : <DeleteSweep sx={{ fontSize: 16 }} />}
          >
            确认清空
          </Button>
        </DialogActions>
      </Dialog>
    </Card>
  )
}
