/*
 * @Author: 1orz cloudorzi@gmail.com
 * @Date: 2025-12-15 10:18:44
 * @LastEditors: 1orz cloudorzi@gmail.com
 * @LastEditTime: 2025-12-15 17:15:00
 * @FilePath: /udx710-backend/frontend/src/pages/Dashboard/components/TemperatureMonitor.tsx
 * @Description: 温度监控（单行紧凑排布，减少上下留白）
 *
 * Copyright (c) 2025 by 1orz, All Rights Reserved.
 */
import { Box, Card, CardContent, Typography, Paper } from '@mui/material'
import { Thermostat } from '@mui/icons-material'
import { getTempColor } from '../utils'
import type { SystemStatsResponse } from '@/api/types'

interface TemperatureMonitorProps {
  systemStats: SystemStatsResponse | null
}

export function TemperatureMonitor({ systemStats }: TemperatureMonitorProps) {
  const temperatureSensors = systemStats?.temperature ?? []
  const hasTemperatureData = temperatureSensors.length > 0

  return (
    <Card sx={{ height: '100%', minHeight: 0 }}>
      <CardContent
        sx={{
          height: '100%',
          minHeight: 0,
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          p: 0.75,
          px: 1.25,
          '&:last-child': { pb: 0.75 },
        }}
      >
        <Box display="flex" alignItems="center" gap={0.75} mb={0.25} flex="0 0 auto">
          <Thermostat color="primary" sx={{ fontSize: 18 }} />
          <Typography variant="subtitle2" color="text.secondary" sx={{ lineHeight: 1.2 }}>
            温度监控
          </Typography>
        </Box>
        {hasTemperatureData ? (
          <Box
            sx={{
              flex: 1,
              minHeight: 0,
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(92px, 1fr))',
              gridAutoRows: 'minmax(34px, 38px)',
              alignContent: 'center',
              gap: 0.4,
              alignItems: 'stretch',
            }}
          >
            {temperatureSensors.map((sensor, idx) => (
              <Paper
                variant="outlined"
                key={idx}
                sx={{
                  height: '100%',
                  minHeight: 0,
                  py: '2px',
                  px: 0.75,
                  textAlign: 'center',
                  boxSizing: 'border-box',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 0,
                  overflow: 'hidden',
                }}
              >
                <Typography
                  variant="caption"
                  color="text.secondary"
                  display="block"
                  noWrap
                  sx={{ width: '100%', fontSize: '0.6rem', lineHeight: 1.15 }}
                >
                  {sensor.type}
                </Typography>
                <Typography
                  variant="h6"
                  fontWeight="bold"
                  color={`${getTempColor(sensor.temperature)}.main`}
                  sx={{ fontSize: '0.98rem', lineHeight: 1.08 }}
                >
                  {sensor.temperature.toFixed(1)}°
                </Typography>
              </Paper>
            ))}
          </Box>
        ) : (
          <Box
            sx={{
              flex: 1,
              minHeight: 0,
              display: 'grid',
              placeItems: 'center',
            }}
          >
            <Typography variant="body2" color="text.secondary">暂无数据</Typography>
          </Box>
        )}
      </CardContent>
    </Card>
  )
}
