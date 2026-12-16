import { Box, Card, CardContent, Typography, useTheme } from '@mui/material'
import { Flight, Public, SwapVert, Tune } from '@mui/icons-material'
import type { ReactNode } from 'react'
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
  icon: ReactNode
  onToggle: () => void
}

function QuickRow({ label, active, hint, icon, onToggle }: QuickRowProps) {
  const theme = useTheme()
  return (
    <Box
      display="flex"
      alignItems="center"
      justifyContent="space-between"
      gap={1}
      sx={{ minHeight: 24 }}
    >
      <Box display="inline-flex" alignItems="center" gap="6px" sx={{ minWidth: 0 }}>
        <Box
          component="span"
          sx={{
            width: 19,
            height: 19,
            borderRadius: '6px',
            border: '1px solid',
            borderColor: 'divider',
            bgcolor: theme.palette.mode === 'dark' ? 'rgba(255,255,255,0.035)' : '#FAFAFA',
            display: 'inline-grid',
            placeItems: 'center',
            color: 'text.secondary',
            flex: '0 0 auto',
            '& .MuiSvgIcon-root': { fontSize: 12 },
          }}
        >
          {icon}
        </Box>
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
          p: '12px 14px !important',
        }}
      >
        <TileHeader icon={<Tune />} title="快捷控制" marginBottom={0.5} />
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
            icon={<SwapVert />}
            onToggle={onToggleData}
          />
          <QuickRow
            label="漫游数据"
            active={roaming?.roaming_allowed || false}
            hint={roaming?.is_roaming ? '漫游中' : roaming?.roaming_allowed ? '开启' : '关闭'}
            icon={<Public />}
            onToggle={onToggleRoaming}
          />
          <QuickRow
            label="飞行模式"
            active={airplaneMode?.enabled || false}
            hint={airplaneMode?.enabled ? '开启' : '关闭'}
            icon={<Flight />}
            onToggle={onToggleAirplaneMode}
          />
        </Box>
      </CardContent>
    </Card>
  )
}
