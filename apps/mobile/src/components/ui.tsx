// Ortak arayüz bileşenleri.
import { MaterialCommunityIcons } from '@expo/vector-icons'
import type { ComponentProps, ReactNode } from 'react'
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native'
import { useState } from 'react'
import { SafeAreaView } from 'react-native-safe-area-context'
import { MAX_WIDTH, colors, fonts, radius, space } from '@/theme'

export type IconName = ComponentProps<typeof MaterialCommunityIcons>['name']

export function Icon({ name, size = 20, color = colors.textSecondary }: { name: IconName; size?: number; color?: string }) {
  return <MaterialCommunityIcons name={name} size={size} color={color} />
}

type TextVariant = 'display' | 'title' | 'heading' | 'body' | 'label' | 'caption' | 'number'

const textStyles: Record<TextVariant, TextStyle> = {
  display: { fontFamily: fonts.display, fontSize: 30, letterSpacing: 2, color: colors.text },
  title: { fontFamily: fonts.displaySemi, fontSize: 22, letterSpacing: 0.6, color: colors.text },
  heading: { fontFamily: fonts.semibold, fontSize: 16, color: colors.text },
  body: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 22, color: colors.text },
  label: { fontFamily: fonts.medium, fontSize: 13, color: colors.textSecondary },
  caption: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 17, color: colors.textMuted },
  number: { fontFamily: fonts.displaySemi, fontSize: 20, color: colors.text, fontVariant: ['tabular-nums'] },
}

export function T({
  variant = 'body',
  style,
  children,
  numberOfLines,
  testID,
}: {
  variant?: TextVariant
  style?: StyleProp<TextStyle>
  children: ReactNode
  numberOfLines?: number
  testID?: string
}) {
  return (
    <Text style={[textStyles[variant], style]} numberOfLines={numberOfLines} testID={testID}>
      {children}
    </Text>
  )
}

/** Ekran kabı: güvenli alan + kaydırma + aşağı çekip yenileme */
export function Screen({
  children,
  refreshing,
  onRefresh,
  scroll = true,
  edges = ['top'],
  testID,
  padded = true,
}: {
  children: ReactNode
  refreshing?: boolean
  onRefresh?: () => void
  scroll?: boolean
  edges?: Array<'top' | 'bottom' | 'left' | 'right'>
  testID?: string
  /** false: kenar boşluğu ve üst boşluk olmadan tam genişlik (görselli başlıklar için) */
  padded?: boolean
}) {
  const inner = <View style={[styles.content, !padded && { paddingHorizontal: 0, paddingTop: 0 }]}>{children}</View>
  return (
    <SafeAreaView style={styles.screen} edges={edges} testID={testID}>
      {scroll ? (
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.gold} colors={[colors.gold]} /> : undefined
          }
        >
          {inner}
        </ScrollView>
      ) : (
        inner
      )}
    </SafeAreaView>
  )
}

export function Card({ children, style, gold, testID }: { children: ReactNode; style?: StyleProp<ViewStyle>; gold?: boolean; testID?: string }) {
  return (
    <View style={[styles.card, gold && styles.cardGold, style]} testID={testID}>
      {children}
    </View>
  )
}

export function SectionHeader({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  return (
    <View style={styles.sectionHeader}>
      <T variant="label" style={styles.sectionTitle}>
        {title.toLocaleUpperCase('tr-TR')}
      </T>
      {action && onAction ? (
        <Pressable onPress={onAction} hitSlop={10} accessibilityRole="button">
          <T variant="label" style={{ color: colors.gold }}>
            {action}
          </T>
        </Pressable>
      ) : null}
    </View>
  )
}

type ButtonVariant = 'gold' | 'outline' | 'ghost' | 'danger'

export function Button({
  title,
  onPress,
  variant = 'gold',
  loading,
  disabled,
  icon,
  testID,
  style,
}: {
  title: string
  onPress: () => void
  variant?: ButtonVariant
  loading?: boolean
  disabled?: boolean
  icon?: IconName
  testID?: string
  style?: StyleProp<ViewStyle>
}) {
  const inactive = disabled || loading
  const fg = variant === 'gold' ? '#1A1407' : variant === 'danger' ? colors.danger : variant === 'outline' ? colors.goldBright : colors.text
  return (
    <Pressable
      onPress={onPress}
      disabled={inactive}
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      style={({ pressed }) => [
        styles.button,
        variant === 'gold' && styles.buttonGold,
        variant === 'outline' && styles.buttonOutline,
        variant === 'ghost' && styles.buttonGhost,
        variant === 'danger' && styles.buttonDanger,
        pressed && !inactive && { opacity: 0.85, transform: [{ scale: 0.99 }] },
        inactive && { opacity: 0.5 },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <View style={styles.buttonInner}>
          {icon ? <Icon name={icon} size={18} color={fg} /> : null}
          <Text style={[styles.buttonText, { color: fg }]}>{title}</Text>
        </View>
      )}
    </Pressable>
  )
}

export function Field({
  label,
  error,
  hint,
  secure,
  ...props
}: TextInputProps & { label: string; error?: string; hint?: string; secure?: boolean }) {
  const [hidden, setHidden] = useState(true)
  const [focused, setFocused] = useState(false)
  return (
    <View style={{ gap: 6 }}>
      <T variant="label">{label}</T>
      <View style={[styles.inputWrap, focused && styles.inputFocused, !!error && styles.inputError]}>
        <TextInput
          placeholderTextColor={colors.textMuted}
          selectionColor={colors.gold}
          style={styles.input}
          secureTextEntry={secure && hidden}
          autoCorrect={false}
          accessibilityLabel={label}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          {...props}
        />
        {secure ? (
          <Pressable onPress={() => setHidden((h) => !h)} hitSlop={10} accessibilityRole="button" accessibilityLabel={hidden ? 'Şifreyi göster' : 'Şifreyi gizle'}>
            <Icon name={hidden ? 'eye-outline' : 'eye-off-outline'} />
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <T variant="caption" style={{ color: colors.danger }}>
          {error}
        </T>
      ) : hint ? (
        <T variant="caption">{hint}</T>
      ) : null}
    </View>
  )
}

export function Banner({ tone = 'danger', text, testID }: { tone?: 'danger' | 'info' | 'success'; text: string; testID?: string }) {
  const c = tone === 'danger' ? colors.danger : tone === 'success' ? colors.success : colors.info
  const bg = tone === 'danger' ? colors.dangerDim : tone === 'success' ? colors.successDim : 'rgba(127,167,224,0.12)'
  return (
    <View style={[styles.banner, { backgroundColor: bg, borderColor: c }]} testID={testID} accessibilityRole="alert">
      <Icon name={tone === 'success' ? 'check-circle' : 'alert-circle-outline'} size={18} color={c} />
      <T variant="body" style={{ flex: 1, fontSize: 14, color: colors.text }}>
        {text}
      </T>
    </View>
  )
}

export function Badge({ text, tone = 'gold' }: { text: string; tone?: 'gold' | 'muted' | 'crimson' | 'success' }) {
  const map = {
    gold: [colors.goldDim, colors.goldBright],
    muted: ['rgba(255,255,255,0.06)', colors.textSecondary],
    crimson: [colors.crimsonDim, '#E58A97'],
    success: [colors.successDim, colors.success],
  } as const
  const [bg, fg] = map[tone]
  return (
    <View style={[styles.badge, { backgroundColor: bg }]}>
      <Text style={[styles.badgeText, { color: fg }]}>{text}</Text>
    </View>
  )
}

/** Henüz geliştirilmemiş bir bölümün açılacağı aşamayı dürüstçe gösterir (tıklanamaz). */
export function PhaseBadge({ phase }: { phase: number }) {
  return <Badge text={`Aşama ${phase}`} tone="muted" />
}

export function Loading({ label = 'Yükleniyor…' }: { label?: string }) {
  return (
    <View style={styles.center} accessibilityLabel={label}>
      <ActivityIndicator color={colors.gold} size="large" />
      <T variant="caption" style={{ marginTop: space.md }}>
        {label}
      </T>
    </View>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <View style={[styles.center, { gap: space.lg }]} testID="error-state">
      <Icon name="alert-circle-outline" size={36} color={colors.danger} />
      <T variant="body" style={{ textAlign: 'center', color: colors.textSecondary }}>
        {message}
      </T>
      <Button title="Tekrar dene" icon="refresh" variant="outline" onPress={onRetry} />
    </View>
  )
}

export function EmptyState({ icon, title, text }: { icon: IconName; title: string; text?: string }) {
  return (
    <View style={styles.empty}>
      <Icon name={icon} size={26} color={colors.textMuted} />
      <T variant="heading" style={{ color: colors.textSecondary, textAlign: 'center' }}>
        {title}
      </T>
      {text ? (
        <T variant="caption" style={{ textAlign: 'center' }}>
          {text}
        </T>
      ) : null}
    </View>
  )
}

export function Divider() {
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border }} />
}

/** Bir satır: etiket solda, değer sağda */
export function Row({ label, value, testID }: { label: string; value: ReactNode; testID?: string }) {
  return (
    <View style={styles.row} testID={testID}>
      <T variant="label">{label}</T>
      {typeof value === 'string' || typeof value === 'number' ? (
        <T variant="body" style={{ fontFamily: fonts.medium, flexShrink: 1, textAlign: 'right' }} numberOfLines={1}>
          {value}
        </T>
      ) : (
        value
      )}
    </View>
  )
}

export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  scroll: { flexGrow: 1, paddingBottom: space.xxl },
  content: { flex: 1, width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center', paddingHorizontal: space.lg, paddingTop: space.md, gap: space.lg },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.lg,
    gap: space.md,
  },
  cardGold: { borderColor: colors.borderStrong, backgroundColor: '#15140F' },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: -space.xs },
  sectionTitle: { letterSpacing: 1.4, fontSize: 12, color: colors.textMuted, fontFamily: fonts.semibold },
  button: { minHeight: 50, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.lg },
  buttonGold: { backgroundColor: colors.gold },
  buttonOutline: { borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.goldDim },
  buttonGhost: { backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderColor: colors.border },
  buttonDanger: { backgroundColor: colors.dangerDim, borderWidth: 1, borderColor: 'rgba(226,106,102,0.35)' },
  buttonInner: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  buttonText: { fontFamily: fonts.semibold, fontSize: 15, letterSpacing: 0.2 },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bgElevated,
    paddingHorizontal: space.md,
    minHeight: 50,
  },
  inputFocused: { borderColor: colors.gold },
  inputError: { borderColor: colors.danger },
  input: { flex: 1, color: colors.text, fontFamily: fonts.regular, fontSize: 16, paddingVertical: 12 },
  banner: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start', borderWidth: 1, borderRadius: radius.md, padding: space.md },
  badge: { borderRadius: radius.pill, paddingHorizontal: 9, paddingVertical: 3, alignSelf: 'flex-start' },
  badgeText: { fontFamily: fonts.semibold, fontSize: 11, letterSpacing: 0.3 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xxl },
  empty: { alignItems: 'center', gap: space.sm, paddingVertical: space.xl, paddingHorizontal: space.lg },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.lg, minHeight: 28 },
})
