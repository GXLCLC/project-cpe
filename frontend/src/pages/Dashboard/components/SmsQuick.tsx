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
import { NorthEast, Sms as SmsIcon } from '@mui/icons-material'
import { alpha } from '@mui/material/styles'
import { api, type SmsMessage } from '@/api'
import { useRefreshInterval } from '@/contexts/RefreshContext'
import { TileIcon } from './bento'

const RECENT_SMS_LIMIT = 3
const SMS_REFRESH_MS = 15000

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

export function SmsQuick() {
  const theme = useTheme()
  const navigate = useNavigate()
  const { refreshKey } = useRefreshInterval()
  const [messages, setMessages] = useState<SmsMessage[]>([])
  const [loading, setLoading] = useState(true)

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

  const isDark = theme.palette.mode === 'dark'
  const mutedColor = theme.palette.text.secondary
  const primaryColor = theme.palette.text.primary
  const dividerColor = theme.palette.divider
  const panelBg = isDark ? 'rgba(255,255,255,0.025)' : '#FAFAFA'
  const amber = isDark ? '#FBBF24' : '#D97706'
  const incomingColor = isDark ? '#2DD4BF' : '#0D9488'
  const outgoingColor = (theme.palette.primary as { main: string }).main

  return (
    <Card sx={{ height: '100%', minHeight: 0 }}>
      <CardContent
        sx={{
          height: '100%',
          minHeight: 0,
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          p: '14px 16px !important',
        }}
      >
        <Box
          display="flex"
          alignItems="center"
          justifyContent="space-between"
          gap={1}
          sx={{ flex: '0 0 auto', minWidth: 0, mb: '9px' }}
        >
          <Box display="inline-flex" alignItems="center" gap={1} sx={{ minWidth: 0 }}>
            <TileIcon>
              <SmsIcon />
            </TileIcon>
            <Typography
              component="div"
              sx={{
                fontSize: '0.8rem',
                fontWeight: 600,
                letterSpacing: '-0.01em',
                color: primaryColor,
                lineHeight: 1.2,
                whiteSpace: 'nowrap',
              }}
            >
              短信快捷
            </Typography>
            <Box
              component="span"
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                height: 22,
                px: 1,
                borderRadius: '999px',
                border: '1px solid',
                borderColor: alpha(amber, 0.28),
                bgcolor: alpha(amber, 0.06),
                color: amber,
                fontSize: '0.6rem',
                fontWeight: 600,
                lineHeight: 1,
                whiteSpace: 'nowrap',
              }}
            >
              <Box
                component="span"
                sx={{ width: 5, height: 5, borderRadius: '50%', bgcolor: 'currentColor' }}
              />
              最近 {RECENT_SMS_LIMIT} 条
            </Box>
          </Box>
          <Button
            size="small"
            variant="outlined"
            endIcon={<NorthEast sx={{ fontSize: '12px !important' }} />}
            onClick={() => void navigate('/sms')}
            sx={{
              height: 24,
              px: 1.25,
              borderRadius: '999px',
              borderColor: dividerColor,
              color: primaryColor,
              bgcolor: 'transparent',
              fontSize: '0.66rem',
              fontWeight: 600,
              lineHeight: 1,
              whiteSpace: 'nowrap',
              flex: '0 0 auto',
              '&:hover': {
                borderColor: dividerColor,
                bgcolor: 'action.hover',
              },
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
          <Box
            sx={{
              flex: 1,
              minHeight: 0,
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, minmax(0, 1fr))' },
              gap: 1,
              overflow: 'hidden',
            }}
          >
            {messages.map((message, index) => {
              const outgoing = message.direction === 'outgoing'
              return (
                <Box
                  key={message.id ?? `${message.phone_number}-${index}`}
                  sx={{
                    border: '1px solid',
                    borderColor: dividerColor,
                    borderRadius: '9px',
                    bgcolor: panelBg,
                    p: '7px 10px',
                    display: 'flex',
                    gap: 1,
                    minWidth: 0,
                    overflow: 'hidden',
                  }}
                >
                  <Box
                    component="span"
                    sx={{
                      width: 26,
                      height: 26,
                      borderRadius: '8px',
                      bgcolor: outgoing ? outgoingColor : incomingColor,
                      color: '#fff',
                      display: 'grid',
                      placeItems: 'center',
                      fontSize: '0.58rem',
                      fontWeight: 700,
                      flex: '0 0 auto',
                    }}
                  >
                    {outgoing ? '发' : '收'}
                  </Box>
                  <Box
                    sx={{
                      minWidth: 0,
                      flex: 1,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '3px',
                    }}
                  >
                    <Box
                      display="flex"
                      alignItems="baseline"
                      justifyContent="space-between"
                      gap={0.75}
                      sx={{ minWidth: 0 }}
                    >
                      <Typography
                        component="span"
                        noWrap
                        sx={{
                          fontSize: '0.66rem',
                          fontWeight: 650,
                          color: primaryColor,
                          lineHeight: 1.2,
                          minWidth: 0,
                        }}
                      >
                        {message.phone_number || '未知号码'}
                      </Typography>
                      <Typography
                        component="span"
                        sx={{
                          fontSize: '0.56rem',
                          color: mutedColor,
                          flex: '0 0 auto',
                          fontVariantNumeric: 'tabular-nums',
                          lineHeight: 1.2,
                        }}
                      >
                        {formatShortTime(message.timestamp)}
                      </Typography>
                    </Box>
                    <Typography
                      component="p"
                      sx={{
                        m: 0,
                        fontSize: '0.6rem',
                        lineHeight: 1.4,
                        color: mutedColor,
                        display: '-webkit-box',
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: 'vertical',
                        overflow: 'hidden',
                        wordBreak: 'break-word',
                        minWidth: 0,
                      }}
                    >
                      {message.content}
                    </Typography>
                  </Box>
                </Box>
              )
            })}
          </Box>
        )}
      </CardContent>
    </Card>
  )
}
