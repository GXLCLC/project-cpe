import { useState, type ReactNode } from 'react'
import { Box, Card, CardContent, IconButton, Tooltip, Typography, useMediaQuery, useTheme } from '@mui/material'
import { Smartphone, Visibility, VisibilityOff } from '@mui/icons-material'
import { StatusBadge, TileIcon } from './bento'
import type { SimInfo } from '@/api/types'

interface SimCardInfoProps {
  simInfo: SimInfo | null
}

const maskTail = (value: string, head = 4, tail = 4) => {
  if (!value) return 'N/A'
  if (value.length <= head + tail) return value
  return `${value.slice(0, head)} •••• ${value.slice(-tail)}`
}

const maskPhone = (value: string) => {
  const digits = value.replace(/\s+/g, '')
  if (digits.length >= 11) {
    return `${digits.slice(0, 3)} **** ${digits.slice(-4)}`
  }
  if (digits.length >= 7) {
    return `${digits.slice(0, 3)} **** ${digits.slice(-2)}`
  }
  return value || 'N/A'
}

function SimInlineField({
  label,
  value,
  title,
  children,
}: {
  label: string
  value?: string
  title?: string
  children?: ReactNode
}) {
  return (
    <Box sx={{ minWidth: 0, flex: '0 1 auto' }}>
      <Typography
        component="div"
        sx={{ fontSize: '0.55rem', color: 'text.secondary', lineHeight: 1.15, whiteSpace: 'nowrap' }}
      >
        {label}
      </Typography>
      {children ?? (
        <Typography
          component="div"
          noWrap
          title={title ?? value}
          sx={{
            mt: '2px',
            fontSize: '0.66rem',
            fontWeight: 550,
            color: 'text.primary',
            lineHeight: 1.2,
            fontFamily: '"Geist Mono", "Cascadia Mono", Consolas, monospace',
            fontVariantNumeric: 'tabular-nums',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {value || 'N/A'}
        </Typography>
      )}
    </Box>
  )
}

export function SimCardInfo({ simInfo }: SimCardInfoProps) {
  const theme = useTheme()
  const isNarrow = useMediaQuery(theme.breakpoints.down('sm'))
  const [showInfo, setShowInfo] = useState(false)

  const phone = simInfo?.phone_numbers?.length ? simInfo.phone_numbers[0] : ''
  const iccid = simInfo?.iccid || ''
  const languages = simInfo?.preferred_languages ?? []

  return (
    <Card sx={{ height: '100%', minHeight: 0 }}>
      <CardContent
        sx={{
          height: '100%',
          minHeight: 0,
          boxSizing: 'border-box',
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          p: '8px 14px !important',
        }}
      >
        <Box display="inline-flex" alignItems="center" gap="7px" sx={{ flex: '0 0 auto' }}>
          <TileIcon size={24}><Smartphone /></TileIcon>
          <Typography
            component="div"
            sx={{
              display: { xs: 'none', sm: 'block' },
              fontSize: '0.76rem',
              fontWeight: 600,
              letterSpacing: '-0.01em',
              color: 'text.primary',
              whiteSpace: 'nowrap',
            }}
          >
            SIM 卡信息
          </Typography>
        </Box>

        <Box sx={{ display: { xs: 'none', sm: 'inline-flex' }, flex: '0 0 auto' }}>
          <StatusBadge state={simInfo?.present ? 'ok' : 'danger'}>
            {simInfo?.present ? '已插入' : '未插入'}
          </StatusBadge>
        </Box>

        <Box
          sx={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-evenly',
            gap: '12px',
            pl: '4px',
            overflow: 'hidden',
          }}
        >
          <SimInlineField label="手机号码" value={showInfo ? phone : maskPhone(phone)} />
          <SimInlineField label="ICCID" value={showInfo ? iccid : maskTail(iccid, 4, 4)} />
          <SimInlineField label="MCC / MNC" value={`${simInfo?.mcc || '?'} / ${simInfo?.mnc || '?'}`} />
          {!isNarrow && (
          <SimInlineField
            label="首选语言"
            value={languages.map((item) => item.toUpperCase()).join(' ') || 'N/A'}
          >
            <Box display="flex" gap="4px" sx={{ mt: '2px' }}>
              {languages.length > 0 ? languages.slice(0, 3).map((lang) => (
                <Box
                  component="span"
                  key={lang}
                  sx={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    height: 16,
                    px: '5px',
                    borderRadius: '4px',
                    border: '1px solid',
                    borderColor: 'divider',
                    bgcolor: 'action.hover',
                    fontSize: '0.54rem',
                    fontWeight: 600,
                    color: 'text.secondary',
                    fontFamily: '"Geist Mono", Consolas, monospace',
                    lineHeight: 1,
                  }}
                >
                  {lang.toUpperCase()}
                </Box>
              )) : (
                <Typography sx={{ fontSize: '0.66rem', color: 'text.secondary', lineHeight: 1.2 }}>N/A</Typography>
              )}
            </Box>
          </SimInlineField>
          )}
        </Box>

        <Tooltip title={showInfo ? '隐藏敏感信息' : '显示完整信息'}>
          <IconButton
            size="small"
            onClick={() => setShowInfo((value) => !value)}
            sx={{ width: 24, height: 24, borderRadius: '6px', color: 'text.secondary', flex: '0 0 auto' }}
          >
            {showInfo ? <VisibilityOff sx={{ fontSize: 14 }} /> : <Visibility sx={{ fontSize: 14 }} />}
          </IconButton>
        </Tooltip>
      </CardContent>
    </Card>
  )
}
