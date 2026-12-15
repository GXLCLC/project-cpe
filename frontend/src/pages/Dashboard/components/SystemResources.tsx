/*
 * @Author: 1orz cloudorzi@gmail.com
 * @Date: 2025-12-10 10:17:25
 * @LastEditors: 1orz cloudorzi@gmail.com
 * @LastEditTime: 2025-12-13 12:44:35
 * @FilePath: /udx710-backend/frontend/src/pages/Dashboard/components/SystemResources.tsx
 * @Description: 
 * 
 * Copyright (c) 2025 by 1orz, All Rights Reserved. 
 */
import { Box, Card, CardContent, Typography, Stack, LinearProgress, Chip, Tooltip } from '@mui/material'
import { useEffect, useRef, useState } from 'react'
import { Speed, Memory, Storage, Thermostat, Usb, Info, Schedule } from '@mui/icons-material'
import { formatBytes, getCpuColor, getMemoryColor, getTempColor } from '../utils'
import type { SystemStatsResponse } from '@/api/types'

interface SystemResourcesProps {
  systemStats: SystemStatsResponse | null
}

const PROGRESS_SMOOTH_DURATION_MS = 720

const easeOutCubic = (value: number) => 1 - Math.pow(1 - value, 3)

const clampProgress = (value: number) => Math.min(Math.max(value, 0), 100)

// 格式化为 UTC+8 时间：yyyy-MM-dd HH:mm:ss
const formatUtc8Time = (date: Date) => {
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000)
  const pad = (value: number, length = 2) => String(value).padStart(length, '0')
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())} ` +
    `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())}`
}

function SmoothLinearProgress({
  value,
  color,
  height,
  borderRadius,
}: {
  value: number
  color: 'primary' | 'secondary' | 'error' | 'info' | 'success' | 'warning' | 'inherit'
  height: number
  borderRadius: number
}) {
  const targetValue = clampProgress(value)
  const [displayValue, setDisplayValue] = useState(targetValue)
  const displayValueRef = useRef(targetValue)
  const frameRef = useRef<number | undefined>(undefined)

  useEffect(() => {
    if (frameRef.current !== undefined) {
      window.cancelAnimationFrame(frameRef.current)
    }

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const startValue = displayValueRef.current

    if (reduceMotion) {
      displayValueRef.current = targetValue
      frameRef.current = window.requestAnimationFrame(() => {
        setDisplayValue(targetValue)
        frameRef.current = undefined
      })
      return () => {
        if (frameRef.current !== undefined) {
          window.cancelAnimationFrame(frameRef.current)
          frameRef.current = undefined
        }
      }
    }

    const startedAt = performance.now()

    const animate = (now: number) => {
      const progress = easeOutCubic(Math.min((now - startedAt) / PROGRESS_SMOOTH_DURATION_MS, 1))
      const nextValue = startValue + (targetValue - startValue) * progress
      displayValueRef.current = nextValue
      setDisplayValue(nextValue)

      if (progress < 1) {
        frameRef.current = window.requestAnimationFrame(animate)
      } else {
        displayValueRef.current = targetValue
        setDisplayValue(targetValue)
        frameRef.current = undefined
      }
    }

    frameRef.current = window.requestAnimationFrame(animate)

    return () => {
      if (frameRef.current !== undefined) {
        window.cancelAnimationFrame(frameRef.current)
        frameRef.current = undefined
      }
    }
  }, [targetValue])

  return (
    <LinearProgress
      variant="determinate"
      value={displayValue}
      color={color}
      sx={{
        height,
        borderRadius,
        '& .MuiLinearProgress-bar': {
          transition: 'none',
        },
      }}
    />
  )
}

export function SystemResources({ systemStats }: SystemResourcesProps) {
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  // 获取主温度
  const getMainTemp = () => {
    if (systemStats?.temperature && systemStats.temperature.length > 0) {
      const socSensor = systemStats.temperature.find(s => s.type.includes('soc'))
      return socSensor?.temperature || systemStats.temperature[0].temperature
    }
    return null
  }

  const mainTemp = getMainTemp()

  return (
    <Card sx={{ height: '100%', minHeight: 0 }}>
      <CardContent
        sx={{
          height: '100%',
          minHeight: 0,
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          '&:last-child': { pb: 2 },
        }}
      >
        <Stack spacing={1.25} sx={{ flex: 1, minHeight: 0, justifyContent: 'space-between' }}>
          <Typography variant="subtitle2" color="text.secondary" sx={{ flex: '0 0 auto' }}>
            时间
          </Typography>

          {/* 本地时间 */}
          <Box display="flex" justifyContent="space-between" alignItems="center" gap={1}>
            <Box display="flex" alignItems="center" gap={0.5} sx={{ flexShrink: 0 }}>
              <Schedule fontSize="small" color="action" />
              <Typography variant="caption" color="text.secondary">本地时间</Typography>
            </Box>
            <Typography
              variant="caption"
              fontWeight="medium"
              noWrap
              sx={{ fontVariantNumeric: 'tabular-nums', fontSize: '0.68rem' }}
            >
              {formatUtc8Time(now)}
            </Typography>
          </Box>

          {/* 运行时间 */}
          <Box display="flex" justifyContent="space-between" alignItems="center" gap={1}>
            <Box display="flex" alignItems="center" gap={0.5} sx={{ flexShrink: 0 }}>
              <Schedule fontSize="small" color="action" />
              <Typography variant="caption" color="text.secondary">运行时间</Typography>
            </Box>
            <Typography variant="caption" fontWeight="medium" noWrap sx={{ fontVariantNumeric: 'tabular-nums', fontSize: '0.68rem' }}>
              {systemStats?.uptime?.uptime_formatted || '-'}
            </Typography>
          </Box>

          <Typography variant="subtitle2" color="text.secondary" sx={{ flex: '0 0 auto', pt: 0.25 }}>
            系统资源
          </Typography>

          {/* CPU 负载 */}
          <Box>
            <Box display="flex" justifyContent="space-between" alignItems="center" mb={0.5}>
              <Box display="flex" alignItems="center" gap={0.5}>
                <Speed fontSize="small" color="action" />
                <Typography variant="caption" color="text.secondary">
                  CPU ({systemStats?.cpu_load?.core_count || '-'}核)
                </Typography>
              </Box>
              <Typography variant="caption" fontWeight="medium">
                {systemStats?.cpu_load ? `${systemStats.cpu_load.load_percent.toFixed(0)}%` : '-'}
              </Typography>
            </Box>
            <SmoothLinearProgress
              value={systemStats?.cpu_load?.load_percent || 0}
              color={getCpuColor(systemStats?.cpu_load?.load_percent || 0)}
              height={4}
              borderRadius={2}
            />
            <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.65rem' }}>
              负载: {systemStats?.cpu_load?.load_1min.toFixed(2) || '-'} / {systemStats?.cpu_load?.load_5min.toFixed(2) || '-'} / {systemStats?.cpu_load?.load_15min.toFixed(2) || '-'}
            </Typography>
          </Box>

          {/* 内存 */}
          <Box>
            <Box display="flex" justifyContent="space-between" alignItems="center" mb={0.5}>
              <Box display="flex" alignItems="center" gap={0.5}>
                <Memory fontSize="small" color="action" />
                <Typography variant="caption" color="text.secondary">内存</Typography>
              </Box>
              <Typography variant="caption" fontWeight="medium">
                {systemStats?.memory ? `${systemStats.memory.used_percent.toFixed(0)}%` : '-'}
              </Typography>
            </Box>
            <SmoothLinearProgress
              value={systemStats?.memory?.used_percent || 0}
              color={getMemoryColor(systemStats?.memory?.used_percent || 0)}
              height={4}
              borderRadius={2}
            />
            {systemStats?.memory && (
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{
                  display: 'block',
                  mt: 0.5,
                  fontSize: '0.65rem',
                  lineHeight: 1.4,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                已用 {formatBytes(systemStats.memory.used_bytes)} / 可用 {formatBytes(systemStats.memory.available_bytes)} / 缓存 {formatBytes(systemStats.memory.cached_bytes)}
              </Typography>
            )}
          </Box>

          {/* 磁盘空间 */}
          {systemStats?.disk && systemStats.disk.length > 0 && (
            <Box>
              <Box display="flex" alignItems="center" gap={0.5} mb={0.5}>
                <Storage fontSize="small" color="action" />
                <Typography variant="caption" color="text.secondary">磁盘</Typography>
              </Box>
              {systemStats.disk.map((disk, idx) => (
                <Box key={idx} sx={{ mb: idx < systemStats.disk.length - 1 ? 0.5 : 0 }}>
                  <Box display="flex" justifyContent="space-between" alignItems="center" mb={0.25} sx={{ minWidth: 0 }}>
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      noWrap
                      sx={{ fontSize: '0.65rem', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', mr: 1 }}
                    >
                      {disk.mount_point}
                    </Typography>
                    <Typography
                      variant="caption"
                      sx={{ fontSize: '0.65rem', flexShrink: 0, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}
                    >
                      {formatBytes(disk.used_bytes)} / {formatBytes(disk.total_bytes)} ({disk.used_percent.toFixed(0)}%)
                    </Typography>
                  </Box>
                  <SmoothLinearProgress
                    value={disk.used_percent}
                    color={getMemoryColor(disk.used_percent)}
                    height={3}
                    borderRadius={1.5}
                  />
                </Box>
              ))}
            </Box>
          )}

          {/* 温度 */}
          <Box display="flex" justifyContent="space-between" alignItems="center">
            <Box display="flex" alignItems="center" gap={0.5}>
              <Thermostat fontSize="small" color="action" />
              <Typography variant="caption" color="text.secondary">温度</Typography>
            </Box>
            {mainTemp !== null ? (
              <Chip
                label={`${mainTemp.toFixed(0)}°C`}
                size="small"
                color={getTempColor(mainTemp)}
              />
            ) : (
              <Typography variant="caption">-</Typography>
            )}
          </Box>

          {/* USB 模式 */}
          <Box display="flex" justifyContent="space-between" alignItems="center">
            <Box display="flex" alignItems="center" gap={0.5}>
              <Usb fontSize="small" color="action" />
              <Typography variant="caption" color="text.secondary">USB 模式</Typography>
            </Box>
            <Box display="flex" alignItems="center" gap={0.5}>
              <Chip
                label={systemStats?.usb_mode?.current_mode_name || 'N/A'}
                size="small"
                color="primary"
                variant="outlined"
              />
              {systemStats?.usb_mode?.needs_reboot && (
                <Tooltip title="需要重启生效">
                  <Info fontSize="small" color="warning" />
                </Tooltip>
              )}
            </Box>
          </Box>
        </Stack>
      </CardContent>
    </Card>
  )
}
