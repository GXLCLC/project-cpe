import { Box, Card, CardContent, Typography, useTheme } from '@mui/material'
import { Thermostat } from '@mui/icons-material'
import {
  BentoProgress,
  StatusBadge,
  THRESHOLD_LABELS,
  TileHeader,
  getTempThresholdState,
  getWorstThresholdState,
  useThresholdColor,
  type ThresholdState,
} from './bento'
import type { SystemStatsResponse } from '@/api/types'

interface TemperatureMonitorProps {
  systemStats: SystemStatsResponse | null
}

function TemperatureTile({
  name,
  temperature,
  state,
}: {
  name: string
  temperature: number
  state: ThresholdState
}) {
  const theme = useTheme()
  const color = useThresholdColor(state)
  const isNormal = state === 'ok'

  return (
    <Box
      sx={{
        minWidth: 0,
        height: '100%',
        minHeight: 60,
        px: '4px',
        py: '5px',
        borderRadius: '8px',
        border: '1px solid',
        borderColor: 'divider',
        bgcolor: theme.palette.mode === 'dark' ? 'rgba(255,255,255,0.025)' : '#FAFAFA',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '2px',
      }}
    >
      <Typography
        component="span"
        noWrap
        title={name}
        sx={{
          maxWidth: '100%',
          fontSize: '0.56rem',
          lineHeight: 1.2,
          color: 'text.secondary',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {name}
      </Typography>
      <Typography
        component="span"
        sx={{
          fontSize: { xs: '0.84rem', sm: '0.95rem' },
          fontWeight: 600,
          letterSpacing: '-0.03em',
          lineHeight: 1.15,
          color: isNormal ? 'text.primary' : color,
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {temperature.toFixed(1)}°
      </Typography>
      <BentoProgress
        value={Math.min(100, Math.max(0, temperature))}
        state={state}
        height={3}
        sx={{ width: '100%', maxWidth: 48, mt: '2px' }}
      />
    </Box>
  )
}

export function TemperatureMonitor({ systemStats }: TemperatureMonitorProps) {
  const temperatureSensors = systemStats?.temperature ?? []
  const hasTemperatureData = temperatureSensors.length > 0

  const temps = temperatureSensors.map((sensor) => sensor.temperature).filter(Number.isFinite)
  const average = temps.length > 0 ? temps.reduce((sum, value) => sum + value, 0) / temps.length : null
  const worstState = getWorstThresholdState(temps.map((value) => getTempThresholdState(value)))

  return (
    <Card sx={{ height: '100%', minHeight: 0 }}>
      <CardContent
        sx={{
          height: '100%',
          minHeight: 0,
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          p: '14px !important',
        }}
      >
        <TileHeader
          icon={<Thermostat />}
          title="温度监控"
          marginBottom={0.75}
          right={(
            <StatusBadge state={worstState}>
              {THRESHOLD_LABELS[worstState]}
              {average !== null ? ` · ${temperatureSensors.length} 个传感器 · 平均 ${average.toFixed(1)}°C` : ' · 暂无数据'}
            </StatusBadge>
          )}
        />

        {hasTemperatureData ? (
          <Box
            sx={{
              flex: 1,
              minHeight: 0,
              display: 'grid',
              gridTemplateColumns: 'repeat(9, minmax(0, 1fr))',
              gap: '6px',
              alignItems: 'stretch',
            }}
          >
            {temperatureSensors.map((sensor, idx) => (
              <TemperatureTile
                key={`${sensor.type}-${idx}`}
                name={sensor.type}
                temperature={sensor.temperature}
                state={getTempThresholdState(sensor.temperature)}
              />
            ))}
          </Box>
        ) : (
          <Box sx={{ flex: 1, minHeight: 0, display: 'grid', placeItems: 'center' }}>
            <Typography variant="body2" color="text.secondary">暂无数据</Typography>
          </Box>
        )}
      </CardContent>
    </Card>
  )
}
