import { Box, Card, CardContent, Typography, useTheme } from '@mui/material'
import { Tune } from '@mui/icons-material'
import { BentoSwitch, TileHeader } from './bento'
import type { AirplaneModeResponse, RoamingResponse } from '@/api/types'

interface QuickControlsProps {
  dataStatus: boolean
  airplaneMode: AirplaneModeResponse | null
  roaming: RoamingResponse | null
  onToggleData: () => void
  onToggleAirplaneMode: () => void
  onToggleRoaming: () => void
}

interface QuickRowProps {
  label: string
  active: boolean
  hint?: string
  onToggle: () => void
}

function QuickRow({ label, active, hint, onToggle }: QuickRowProps) {
  const theme = useTheme()
  return (
    <Box
      display="flex"
      alignItems="center"
      justifyContent="space-between"
      gap={1}
      sx={{ minHeight: 24 }}
    >
      <Box display="inline-flex" alignItems="baseline" gap="6px" sx={{ minWidth: 0 }}>
        <Typography
          component="span"
          sx={{
            fontSize: '0.78rem',
            fontWeight: 500,
            color: theme.palette.text.primary,
            whiteSpace: 'nowrap',
          }}
        >
          {label}
        </Typography>
        {hint && (
          <Typography
            component="span"
            sx={{
              fontSize: '0.62rem',
              color: theme.palette.text.secondary,
              whiteSpace: 'nowrap',
            }}
          >
            {hint}
          </Typography>
        )}
      </Box>
      <BentoSwitch checked={active} onChange={onToggle} />
    </Box>
  )
}

export function QuickControls({
  dataStatus,
  airplaneMode,
  roaming,
  onToggleData,
  onToggleAirplaneMode,
  onToggleRoaming,
}: QuickControlsProps) {
  return (
    <Card sx={{ height: '100%', minHeight: 0 }}>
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
        <TileHeader icon={<Tune />} title="快捷控制" marginBottom={0.75} />
        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-evenly',
            gap: 0.25,
          }}
        >
          <QuickRow
            label="数据连接"
            active={dataStatus}
            hint={dataStatus ? '开启' : '关闭'}
            onToggle={onToggleData}
          />
          <QuickRow
            label="漫游数据"
            active={roaming?.roaming_allowed || false}
            hint={roaming?.is_roaming ? '漫游中' : roaming?.roaming_allowed ? '开启' : '关闭'}
            onToggle={onToggleRoaming}
          />
          <QuickRow
            label="飞行模式"
            active={airplaneMode?.enabled || false}
            hint={airplaneMode?.enabled ? '开启' : '关闭'}
            onToggle={onToggleAirplaneMode}
          />
        </Box>
      </CardContent>
    </Card>
  )
}
