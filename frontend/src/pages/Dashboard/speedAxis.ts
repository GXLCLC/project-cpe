/**
 * 实时网速趋势图 Y 轴统一量程（nice scale）
 *
 * 规则：
 * - 步长统一为 1 / 2 / 5 × 10^n 的整数友好值（禁止两位小数刻度）
 * - 顶部最大值 = 向上取整到友好步长(共享峰值 × 1.25)，至少保留 20% 顶部留白
 * - 同一卡片内所有接口共用一套量程（传入所有接口的全局峰值）
 * - 最低刻度固定为 0，不出现负刻度；单位只标注在最上方刻度
 */

export const SPEED_AXIS_UNITS = ['KB/s', 'MB/s', 'GB/s'] as const
export const SPEED_AXIS_MIN_KB_TOP = 4

export interface SpeedAxisTick {
  value: number
  label: string
  /** 0（顶部）~ 100（底部） */
  y: number
}

export interface SpeedAxis {
  /** 顶部刻度对应的字节/秒，用于曲线纵向映射 */
  maxBytesPerSec: number
  /** 顶部刻度数值（展示单位下） */
  maxValue: number
  unit: string
  ticks: SpeedAxisTick[]
}

/** 返回不小于 rawStep 的友好步长：1 / 2 / 5 × 10^n，最小为 1（禁止小数/两位小数刻度） */
export const niceSpeedStep = (rawStep: number): number => {
  const safe = Number.isFinite(rawStep) ? Math.max(rawStep, 1) : 1
  const exponent = Math.floor(Math.log10(safe))
  const magnitude = 10 ** exponent
  const fraction = safe / magnitude
  const nice = fraction < 1.5 ? 1 : fraction < 3.5 ? 2 : fraction < 7.5 ? 5 : 10
  return Math.max(1, nice * magnitude)
}

/** 构建统一 Y 轴量程（peakBytesPerSec 为同一卡片所有接口的全局峰值） */
export const buildSpeedAxis = (peakBytesPerSec: number): SpeedAxis => {
  const peak = Number.isFinite(peakBytesPerSec) ? Math.max(peakBytesPerSec, 0) : 0

  // 按峰值选择展示单位（最低 KB/s），峰值跨越阈值时整体迁移到更大的单位
  const unitIndex = peak >= 1024 ** 3
    ? 2
    : peak >= 1024 ** 2
      ? 1
      : 0
  const unitScale = 1024 ** (unitIndex + 1)
  const unit = SPEED_AXIS_UNITS[unitIndex]
  const peakInUnit = peak / unitScale
  // 顶部 = 峰值 × 1.25（向上取整，确保最高曲线与顶部留出 ≥20% 空白）
  const desiredMax = peakInUnit * 1.25

  // 以 4 个主间隔为目标挑选 1/2/5×10^n 步长
  let step = niceSpeedStep(desiredMax / 4)
  step = Math.max(1, step)

  let stepCount = Math.max(1, Math.ceil(desiredMax / step))
  let topValue = step * stepCount

  // 低速 / 空闲时保证至少 0~4 KB/s 的整数刻度，避免只有 0 / 1 两档
  if (unitIndex === 0 && topValue < SPEED_AXIS_MIN_KB_TOP) {
    step = 1
    topValue = SPEED_AXIS_MIN_KB_TOP
    stepCount = topValue
  }

  const ticks: SpeedAxisTick[] = Array.from({ length: stepCount + 1 }, (_, index) => {
    const value = step * index
    return {
      value,
      // 单位只在最上方刻度标注一次
      label: index === stepCount ? `${value} ${unit}` : `${value}`,
      y: 100 - (value / topValue) * 100,
    }
  })

  return {
    maxBytesPerSec: topValue * unitScale,
    maxValue: topValue,
    unit,
    ticks,
  }
}
