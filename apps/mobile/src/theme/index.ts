// HANEDAN ONLINE görsel dili: mürekkep siyahı zemin, pirinç altını vurgu, bordo ikincil renk.
export const colors = {
  bg: '#0A0C11',
  bgElevated: '#10131A',
  surface: '#141822',
  surfaceHigh: '#1B2030',
  border: 'rgba(255,255,255,0.07)',
  borderStrong: 'rgba(201,164,92,0.35)',
  gold: '#C9A45C',
  goldBright: '#E6C887',
  goldDim: 'rgba(201,164,92,0.14)',
  crimson: '#9B3443',
  crimsonDim: 'rgba(155,52,67,0.18)',
  text: '#EEE8DC',
  textSecondary: '#A4A9B6',
  textMuted: '#6E7484',
  success: '#5BBF8E',
  successDim: 'rgba(91,191,142,0.14)',
  danger: '#E26A66',
  dangerDim: 'rgba(226,106,102,0.14)',
  info: '#7FA7E0',
} as const

export const fonts = {
  display: 'Cinzel_700Bold',
  displaySemi: 'Cinzel_600SemiBold',
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
} as const

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 28 } as const
export const radius = { sm: 10, md: 14, lg: 18, xl: 24, pill: 999 } as const

/** İçerik genişliği (tablet/web'de ortalanır) */
export const MAX_WIDTH = 560
