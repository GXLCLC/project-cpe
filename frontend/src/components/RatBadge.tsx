import { Box, useTheme } from '@mui/material'
import { alpha } from '@mui/material/styles'

interface RatBadgeProps {
  /** 制式原始值：nr / lte / NR / LTE / 5G / 4G 等 */
  tech?: string | null
  /** 表格 RAT 列使用短文案：NR / LTE */
  short?: boolean
  /** 紧凑尺寸（表格单元格） */
  compact?: boolean
}

/**
 * RAT / 网络制式胶囊：5G NR 使用淡蓝底、深蓝字（LTE 同色系），
 * 用于 Hero 制式胶囊与 RAT 列（NR / LTE）。
 */
export function RatBadge({ tech, short = false, compact = false }: RatBadgeProps) {
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const raw = (tech || '').trim().toLowerCase()
  const isNr = raw.includes('nr') || raw.includes('5g')
  const isLte = raw.includes('lte') || raw.includes('4g')
  const isRat = isNr || isLte
  const label = isNr
    ? (short ? 'NR' : '5G NR')
    : isLte
      ? (short ? 'LTE' : '4G LTE')
      : (tech?.trim() ? tech.trim().toUpperCase() : '-')

  const bg = isDark ? 'rgba(59, 130, 246, 0.16)' : '#EFF6FF'
  const fg = isDark ? '#93C5FD' : '#1D4ED8'
  const border = isDark ? alpha('#60A5FA', 0.28) : alpha('#2563EB', 0.20)

  return (
    <Box
      component="span"
      title={label}
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        height: compact ? 18 : 22,
        px: compact ? '6px' : '8px',
        borderRadius: '999px',
        border: '1px solid',
        borderColor: isRat ? border : 'divider',
        bgcolor: isRat ? bg : (isDark ? 'rgba(255,255,255,0.05)' : '#F4F4F5'),
        color: isRat ? fg : 'text.secondary',
        fontSize: compact ? '0.58rem' : '0.64rem',
        fontWeight: 650,
        lineHeight: 1,
        whiteSpace: 'nowrap',
        flex: '0 0 auto',
        letterSpacing: '0.01em',
      }}
    >
      {label}
    </Box>
  )
}
