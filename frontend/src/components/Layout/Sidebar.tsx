/*
 * @Author: 1orz cloudorzi@gmail.com
 * @Date: 2025-12-10 09:19:05
 * @LastEditors: 1orz cloudorzi@gmail.com
 * @LastEditTime: 2025-12-13 12:43:08
 * @FilePath: /udx710-backend/frontend/src/components/Layout/Sidebar.tsx
 * @Description: 
 * 
 * Copyright (c) 2025 by 1orz, All Rights Reserved. 
 */
import { useNavigate, useLocation } from 'react-router-dom'
import {
  Drawer,
  List,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Toolbar,
  Divider,
  Box,
  Typography,
  Link,
} from '@mui/material'
import {
  Dashboard as DashboardIcon,
  Devices as DevicesIcon,
  SignalCellularAlt as SignalIcon,
  Lan as LanIcon,
  Settings as SettingsIcon,
  Terminal as TerminalIcon,
  Phone as PhoneIcon,
  Sms as SmsIcon,
  GitHub as GitHubIcon,
  WebAsset as WebTerminalIcon,
  SystemUpdateAlt as OtaIcon,
} from '@mui/icons-material'
import { useTheme as useAppTheme } from '../../contexts/ThemeContext'

interface SidebarProps {
  drawerWidth: number
  mobileOpen: boolean
  desktopOpen: boolean
  onClose: () => void
  isMobile: boolean
}

// 导航菜单项（已整合网络接口和频段锁定到网络状态）
const menuItems = [
  { path: '/', label: '仪表盘', icon: DashboardIcon },
  { path: '/device', label: '设备信息', icon: DevicesIcon },
  { path: '/network', label: '网络状态', icon: SignalIcon },
  { path: '/dhcp', label: 'DHCP客户端', icon: LanIcon },
  { path: '/phone', label: '电话管理', icon: PhoneIcon },
  { path: '/sms', label: '短信管理', icon: SmsIcon },
  { path: '/config', label: '系统配置', icon: SettingsIcon },
  { path: '/ota', label: 'OTA 更新', icon: OtaIcon },
  { path: '/at-console', label: 'AT控制台', icon: TerminalIcon },
  { path: '/terminal', label: 'Web终端', icon: WebTerminalIcon },
]

export default function Sidebar({ drawerWidth, mobileOpen, desktopOpen, onClose, isMobile }: SidebarProps) {
  const navigate = useNavigate()
  const location = useLocation()
  const { deviceName } = useAppTheme()
  const gitBranch = __GIT_BRANCH__
  const gitCommit = __GIT_COMMIT__
  const buildInfo = gitBranch && gitCommit ? ` (${gitBranch}/${gitCommit})` : ''

  const handleNavigation = (path: string): void => {
    void navigate(path)
    if (isMobile) {
      onClose()
    }
  }

  const drawer = (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <Toolbar sx={{ minHeight: '64px !important', px: 2 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Box
            sx={{
              width: 26,
              height: 26,
              borderRadius: '7px',
              bgcolor: 'text.primary',
              color: 'background.paper',
              display: 'grid',
              placeItems: 'center',
              fontSize: '0.6rem',
              fontWeight: 700,
              letterSpacing: '-0.04em',
              flex: '0 0 auto',
            }}
          >
            U7
          </Box>
          <Typography
            noWrap
            component="div"
            sx={{ fontSize: '0.84rem', fontWeight: 600, letterSpacing: '-0.01em', color: 'text.primary' }}
          >
            {deviceName}
          </Typography>
        </Box>
      </Toolbar>
      <Divider />
      <List sx={{ flexGrow: 1, px: 1, py: 1.25 }}>
        {menuItems.map((item) => {
          const IconComponent = item.icon
          const selected = location.pathname === item.path
          return (
            <ListItem key={item.path} disablePadding sx={{ mb: 0.25 }}>
              <ListItemButton
                selected={selected}
                onClick={() => handleNavigation(item.path)}
                sx={{
                  minHeight: 42,
                  py: 0.5,
                  px: 1,
                  borderRadius: '8px',
                  color: selected ? 'text.primary' : 'text.secondary',
                  '&.Mui-selected': {
                    bgcolor: 'action.selected',
                    '&:hover': { bgcolor: 'action.selected' },
                  },
                  '&:hover': { bgcolor: 'action.hover' },
                }}
              >
                <ListItemIcon sx={{ minWidth: 34, color: 'inherit' }}>
                  <IconComponent sx={{ fontSize: 22 }} />
                </ListItemIcon>
                <ListItemText
                  primary={item.label}
                  primaryTypographyProps={{
                    fontSize: '0.95rem',
                    fontWeight: selected ? 600 : 500,
                    letterSpacing: '-0.005em',
                  }}
                />
              </ListItemButton>
            </ListItem>
          )
        })}
      </List>
      {/* Footer with copyright */}
      <Box sx={{ px: 1.5, py: 1.5, borderTop: 1, borderColor: 'divider' }}>
        <Link
          href="https://github.com/GXLCLC/project-cpe"
          target="_blank"
          rel="noopener noreferrer"
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 0.5,
            color: 'text.secondary',
            textDecoration: 'none',
            fontSize: '0.64rem',
            '&:hover': {
              color: 'text.primary',
            },
          }}
        >
          <GitHubIcon sx={{ fontSize: 15 }} />
          <Typography variant="caption" color="inherit" noWrap sx={{ fontSize: '0.62rem' }}>
            GXLCLC/project-cpe
          </Typography>
        </Link>
        <Typography
          variant="caption"
          color="text.disabled"
          sx={{ display: 'block', mt: 0.5, fontSize: '0.56rem', fontFamily: 'monospace', lineHeight: 1.35, wordBreak: 'break-all' }}
        >
          v{__APP_VERSION__}{buildInfo}
        </Typography>
        <Typography variant="caption" color="text.disabled" sx={{ display: 'block', mt: 0.25, fontSize: '0.56rem' }}>
          Copyright 2025 1orz
        </Typography>
      </Box>
    </Box>
  )

  return (
    <Box
      component="nav"
      sx={{ 
        width: { xs: 0, sm: desktopOpen ? drawerWidth : 0 },
        flexShrink: { sm: 0 },
        transition: 'width 0.3s',
      }}
    >
      {/* 移动端抽屉 */}
      <Drawer
        variant="temporary"
        open={mobileOpen}
        onClose={onClose}
        ModalProps={{
          keepMounted: true, // 提升移动端性能
        }}
        sx={{
          display: { xs: 'block', sm: 'none' },
          '& .MuiDrawer-paper': {
            boxSizing: 'border-box',
            width: drawerWidth,
            bgcolor: 'background.paper',
            borderRight: '1px solid',
            borderColor: 'divider',
            backgroundImage: 'none',
          },
        }}
      >
        {drawer}
      </Drawer>

      {/* 桌面端可折叠抽屉 */}
      <Drawer
        variant="persistent"
        open={desktopOpen}
        sx={{
          display: { xs: 'none', sm: 'block' },
          '& .MuiDrawer-paper': {
            boxSizing: 'border-box',
            width: drawerWidth,
            transition: 'transform 0.3s',
            bgcolor: 'background.paper',
            borderRight: '1px solid',
            borderColor: 'divider',
            backgroundImage: 'none',
          },
        }}
      >
        {drawer}
      </Drawer>
    </Box>
  )
}

