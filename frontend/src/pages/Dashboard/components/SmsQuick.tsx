import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  Typography,
  useTheme,
} from '@mui/material'
import { ArrowForward, Sms as SmsIcon } from '@mui/icons-material'
import { alpha } from '@mui/material/styles'
import { api, type SmsMessage, type SimInfo } from '@/api'
import { useRefreshInterval } from '@/contexts/RefreshContext'
import { SoftPill, TileIcon } from './bento'

const RECENT_SMS_LIMIT = 3
const SMS_REFRESH_MS = 15000

interface SmsQuickProps {
  simInfo?: SimInfo | null
}

const formatShortTime = (timestamp: string) => {
  try {
    const date = new Date(timestamp)
    if (Number.isNaN(date.getTime())) return timestamp
    const now = new Date()
    if (date.toDateString() === now.toDateString()) {
      return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
    }
    return date.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
  } catch {
    return timestamp
  }
}

const getCarrierChar = (simInfo?: SimInfo | null) => {
  const rawMnc = (simInfo?.mnc || '').trim()
  if (!rawMnc) return '信'
  const mnc = rawMnc.padStart(2, '0')
  if (['00', '02', '04', '07', '08'].includes(mnc)) return '移'
  if (['01', '06', '09'].includes(mnc)) return '联'
  if (['03', '05', '11'].includes(mnc)) return '电'
  if (mnc === '15') return '广'
  return '信'
}

// 服务号（短号码 / 106 / 100 开头）显示号段前两位，手机号显示归属运营商简称
const getSmsBadge = (message: SmsMessage, simInfo?: SimInfo | null) => {
  const digits = (message.phone_number || '').replace(/\D/g, '')
  if (!digits) return { text: '信', solid: false }
  const isServiceNumber = digits.length <= 6 || digits.startsWith('106') || digits.startsWith('100')
  if (isServiceNumber) {
    return { text: digits.slice(0, 2), solid: false }
  }
  return { text: getCarrierChar(simInfo), solid: true }
}

export function SmsQuick({ simInfo }: SmsQuickProps) {
  const theme = useTheme()
  const navigate = useNavigate()
  const { refreshKey } = useRefreshInterval()
  const [messages, setMessages] = useState<SmsMessage[]>([])
  const [loading, setLoading] = useState(true)
  const primaryMain = (theme.palette.primary as { main: string }).main
  const mutedColor = theme.palette.text.secondary
  const dividerColor = theme.palette.divider

  useEffect(() => {
    let cancelled = false

    const load = async () => {
      try {
        const response = await api.getSmsList({ limit: RECENT_SMS_LIMIT, offset: 0 })
        if (cancelled) return
        if (response.status === 'ok' && Array.isArray(response.data)) {
          setMessages(response.data.slice(0, RECENT_SMS_LIMIT))
        }
      } catch (error) {
        console.warn('获取最近短信失败:', error)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void load()
    const timer = window.setInterval(() => {
      void load()
    }, SMS_REFRESH_MS)

    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [refreshKey])

  return (
    <Card sx={{ height: '100%', minHeight: 0 }}>
      <CardContent
        sx={{
          height: '100%',
          minHeight: 0,
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          p: '13px 16px !important',
        }}
      >
        <Box
          display="flex"
          alignItems="center"
          justifyContent="space-between"
          gap={1}
          sx={{ flex: '0 0 auto', minWidth: 0, mb: 0.75 }}
        >
          <Box display="inline-flex" alignItems="center" gap="8px" sx={{ minWidth: 0 }}>
            <TileIcon><SmsIcon /></TileIcon>
            <Typography
              component="div"
              sx={{
                fontSize: '0.84rem',
                fontWeight: 650,
                letterSpacing: '-0.015em',
                color: 'text.primary',
                lineHeight: 1.2,
                whiteSpace: 'nowrap',
              }}
            >
              短信快捷
            </Typography>
            <SoftPill color={mutedColor} height={20} fontSize="0.62rem">
              最近 {RECENT_SMS_LIMIT} 条
            </SoftPill>
          </Box>
          <Button
            size="small"
            variant="text"
            color="primary"
            endIcon={<ArrowForward sx={{ fontSize: '14px !important' }} />}
            onClick={() => void navigate('/sms')}
            sx={{
              minWidth: 0,
              height: 24,
              px: '6px',
              py: 0,
              fontSize: '0.7rem',
              fontWeight: 600,
              color: 'primary.main',
              lineHeight: 1,
              flex: '0 0 auto',
              '&:hover': { bgcolor: alpha(primaryMain, 0.06) },
            }}
          >
            全部短信
          </Button>
        </Box>

        {loading ? (
          <Box sx={{ flex: 1, minHeight: 0, display: 'grid', placeItems: 'center' }}>
            <CircularProgress size={18} />
          </Box>
        ) : messages.length === 0 ? (
          <Box sx={{ flex: 1, minHeight: 0, display: 'grid', placeItems: 'center' }}>
            <Typography variant="body2" color="text.secondary">暂无短信</Typography>
          </Box>
        ) : (
          <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            {messages.map((message, index) => {
              const badge = getSmsBadge(message, simInfo)
              return (
                <Box
                  key={message.id ?? `${message.phone_number}-${index}`}
                  sx={{
                    flex: 1,
                    minHeight: 0,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    minWidth: 0,
                    overflow: 'hidden',
                    borderBottom: index < messages.length - 1 ? '1px solid' : 'none',
                    borderColor: dividerColor,
                  }}
                >
                  <Box
                    component="span"
                    sx={{
                      width: 28,
                      height: 28,
                      borderRadius: '8px',
                      border: badge.solid ? 'none' : '1px solid',
                      borderColor: alpha(primaryMain, 0.14),
                      bgcolor: badge.solid ? primaryMain : alpha(primaryMain, 0.1),
                      color: badge.solid ? '#fff' : primaryMain,
                      display: 'grid',
                      placeItems: 'center',
                      fontSize: '0.62rem',
                      fontWeight: 700,
                      lineHeight: 1,
                      flex: '0 0 auto',
                    }}
                  >
                    {badge.text}
                  </Box>
                  <Typography
                    component="span"
                    noWrap
                    title={message.phone_number || '未知号码'}
                    sx={{
                      fontSize: '0.72rem',
                      fontWeight: 650,
                      color: 'text.primary',
                      lineHeight: 1.2,
                      flex: '0 1 auto',
                      maxWidth: '34%',
                      minWidth: 0,
                    }}
                  >
                    {message.phone_number || '未知号码'}
                  </Typography>
                  <Typography
                    component="span"
                    noWrap
                    title={message.content}
                    sx={{
                      flex: 1,
                      minWidth: 0,
                      fontSize: '0.7rem',
                      color: 'text.secondary',
                      lineHeight: 1.2,
                    }}
                  >
                    {message.content}
                  </Typography>
                  <Typography
                    component="span"
                    sx={{
                      fontSize: '0.6rem',
                      color: mutedColor,
                      flex: '0 0 auto',
                      fontVariantNumeric: 'tabular-nums',
                      lineHeight: 1.2,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {formatShortTime(message.timestamp)}
                  </Typography>
                </Box>
              )
            })}
          </Box>
        )}
      </CardContent>
    </Card>
  )
}
