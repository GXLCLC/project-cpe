import { useState, type ReactNode } from 'react'
import { Box, Card, CardContent, IconButton, Tooltip, Typography, useTheme } from '@mui/material'
import { Smartphone, Visibility, VisibilityOff } from '@mui/icons-material'
import { StatusBadge, TileHeader } from './bento'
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

function SimField({
  label,
  value,
  mono = true,
  children,
}: {
  label: string
  value?: string
  mono?: boolean
  children?: ReactNode
}) {
  const theme = useTheme()
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography
        component="div"
        sx={{ fontSize: '0.6rem', color: theme.palette.text.secondary, lineHeight: 1.2 }}
      >
        {label}
      </Typography>
      {children ?? (
        <Typography
          component="div"
          noWrap
          title={value}
          sx={{
            mt: '2px',
            fontSize: '0.72rem',
            fontWeight: 550,
            color: theme.palette.text.primary,
            lineHeight: 1.25,
            fontFamily: mono ? '"Geist Mono", "Cascadia Mono", Consolas, monospace' : 'inherit',
            fontVariantNumeric: 'tabular-nums',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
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
  const [showInfo, setShowInfo] = useState(false)

  const phone = simInfo?.phone_numbers?.length ? simInfo.phone_numbers[0] : ''
  const iccid = simInfo?.iccid || ''
  const imsi = simInfo?.imsi || ''
  const smsCenter = simInfo?.sms_center || ''
  const languages = simInfo?.preferred_languages ?? []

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
          icon={<Smartphone />}
          title="SIM 卡信息"
          marginBottom={0.75}
          right={(
            <Box display="inline-flex" alignItems="center" gap={0.5}>
              <StatusBadge state={simInfo?.present ? 'ok' : 'danger'}>
                {simInfo?.present ? '已插入' : '未插入'}
              </StatusBadge>
              <Tooltip title={showInfo ? '隐藏敏感信息' : '显示完整信息'}>
                <IconButton
                  size="small"
                  onClick={() => setShowInfo((value) => !value)}
                  sx={{ width: 24, height: 24, borderRadius: '6px', color: 'text.secondary' }}
                >
                  {showInfo ? <VisibilityOff sx={{ fontSize: 14 }} /> : <Visibility sx={{ fontSize: 14 }} />}
                </IconButton>
              </Tooltip>
            </Box>
          )}
        />

        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1.06fr) minmax(0, 1fr)',
            columnGap: 2,
            rowGap: 0.85,
            alignContent: 'center',
          }}
        >
          <SimField label="手机号码" value={showInfo ? phone : maskPhone(phone)} />
          <SimField label="MCC / MNC" value={`${simInfo?.mcc || '?'} / ${simInfo?.mnc || '?'}`} />
          <SimField label="ICCID" value={showInfo ? iccid : maskTail(iccid, 4, 4)} />
          <SimField label="IMSI" value={showInfo ? imsi : maskTail(imsi, 5, 4)} />
          <SimField label="短信中心" value={showInfo ? smsCenter : maskTail(smsCenter, 4, 2)} />
          <SimField label="首选语言" value={languages.map((item) => item.toUpperCase()).join(' ') || 'N/A'}>
            <Box display="flex" gap="4px" sx={{ mt: '2px' }}>
              {languages.length > 0 ? languages.slice(0, 3).map((lang) => (
                <Box
                  component="span"
                  key={lang}
                  sx={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    height: 17,
                    px: '6px',
                    borderRadius: '5px',
                    border: `1px solid ${theme.palette.divider}`,
                    bgcolor: theme.palette.mode === 'dark' ? 'rgba(255,255,255,0.035)' : '#FAFAFA',
                    fontSize: '0.56rem',
                    fontWeight: 600,
                    color: theme.palette.text.secondary,
                    fontFamily: '"Geist Mono", Consolas, monospace',
                    lineHeight: 1,
                  }}
                >
                  {lang.toUpperCase()}
                </Box>
              )) : (
                <Typography sx={{ fontSize: '0.72rem', color: 'text.secondary', lineHeight: 1.25 }}>N/A</Typography>
              )}
            </Box>
          </SimField>
        </Box>
      </CardContent>
    </Card>
  )
}
