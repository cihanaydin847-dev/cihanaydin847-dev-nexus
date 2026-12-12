// Tekrar kullanılan liste satırları: işlem, dünya olayı, bildirim, görev.
import { router } from 'expo-router'
import { Pressable, StyleSheet, View } from 'react-native'
import type { LedgerLineDto, NotificationDto, TaskDto, WorldEventDto } from '@hanedan/shared'
import { Emblem } from './Emblem'
import { Icon, PhaseBadge, T, type IconName } from './ui'
import { formatAkce, formatDateTime, formatRelative, signedAkce } from '@/lib/format'
import { colors, fonts, space } from '@/theme'

const TX_LABEL: Record<string, string> = {
  STARTING_GRANT: 'Başlangıç sermayesi',
  TRANSFER: 'Transfer',
  ADMIN_ADJUSTMENT: 'Yönetici düzeltmesi',
  REVERSAL: 'İptal / iade',
  DYNASTY_FOUNDING_FEE: 'Hanedan kuruluş harcı',
  DYNASTY_DEPOSIT: 'Hanedan kasasına bağış',
  DYNASTY_PAYOUT: 'Hanedan kasasından ödeme',
  DYNASTY_BONUS: 'Hanedan katılım primi',
  DYNASTY_DISSOLUTION: 'Hanedan dağılışı — kasa devri',
  SALARY: 'Maaş',
  SAVINGS_DEPOSIT: 'Birikime para yatırma',
  SAVINGS_WITHDRAWAL: 'Birikimden para çekme',
  LOAN_DISBURSEMENT: 'Kredi',
  LOAN_REPAYMENT: 'Kredi geri ödemesi',
  COMPANY_FOUNDING: 'Şirket kuruluşu',
  COMPANY_DEPOSIT: 'Şirkete sermaye',
  SHARE_TRADE: 'Hisse alım satımı',
  DIVIDEND: 'Kâr payı',
  COMPANY_SALE: 'Ürün / hizmet alımı',
  TRADE_PAYMENT: 'Sözleşme ödemesi',
  COMPANY_LIQUIDATION: 'Şirket tasfiye payı',
}

export function TransactionRow({ tx, onPress }: { tx: LedgerLineDto; onPress?: () => void }) {
  const incoming = !tx.amount.startsWith('-')
  const row = (
    <View style={s.row} testID="tx-row">
      <View style={[s.iconBox, { backgroundColor: incoming ? colors.successDim : colors.dangerDim }]}>
        <Icon name={incoming ? 'arrow-down-bold' : 'arrow-up-bold'} size={16} color={incoming ? colors.success : colors.danger} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <T variant="body" style={{ fontFamily: fonts.medium, fontSize: 14 }} numberOfLines={1}>
          {TX_LABEL[tx.type] ?? tx.description}
        </T>
        <T variant="caption" numberOfLines={1}>
          {tx.counterparty ? `${tx.counterparty} · ` : ''}
          {formatDateTime(tx.createdAt)}
        </T>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 2 }}>
        <T variant="body" style={{ fontFamily: fonts.semibold, fontSize: 14, color: incoming ? colors.success : colors.danger }}>
          {signedAkce(tx.amount, formatAkce)}
        </T>
        <T variant="caption">Bakiye {formatAkce(tx.balanceAfter)}</T>
      </View>
    </View>
  )
  if (!onPress) return row
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityHint="İşlem ayrıntısı">
      {row}
    </Pressable>
  )
}

const EVENT_ICON: Record<string, IconName> = {
  'citizen.joined': 'flag-variant-outline',
  'dynasty.founded': 'shield-crown-outline',
  'dynasty.head_changed': 'crown-outline',
  'dynasty.transfer_in': 'swap-horizontal',
  'dynasty.dissolved': 'flag-remove-outline',
  'career.hired': 'briefcase-check-outline',
  'loan.defaulted': 'alert-octagon-outline',
}

export function WorldEventRow({ e }: { e: WorldEventDto }) {
  const content = (
    <View style={s.row}>
      {e.actor ? (
        <Emblem index={e.actor.avatar} size={36} />
      ) : (
        <View style={[s.iconBox, { backgroundColor: colors.goldDim }]}>
          <Icon name={EVENT_ICON[e.kind] ?? 'history'} size={16} color={colors.gold} />
        </View>
      )}
      <View style={{ flex: 1, gap: 2 }}>
        <T variant="body" style={{ fontSize: 14 }} numberOfLines={2}>
          {e.title}
        </T>
        <T variant="caption" numberOfLines={2}>
          {e.body ? `${e.body} · ` : ''}
          {formatRelative(e.createdAt)}
        </T>
      </View>
    </View>
  )
  if (!e.actor) return content
  return (
    <Pressable onPress={() => router.push(`/oyuncu/${e.actor!.id}`)} accessibilityRole="button" testID="agenda-row">
      {content}
    </Pressable>
  )
}

export function NotificationRow({ n, onPress }: { n: NotificationDto; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={s.row} accessibilityRole={onPress ? 'button' : undefined} testID="notification-row">
      <View style={[s.dot, { backgroundColor: n.readAt ? 'transparent' : colors.gold }]} />
      <View style={{ flex: 1, gap: 3 }}>
        <T variant="body" style={{ fontFamily: n.readAt ? fonts.regular : fonts.semibold, fontSize: 14 }}>
          {n.title}
        </T>
        <T variant="caption" style={{ color: colors.textSecondary }}>
          {n.body}
        </T>
        <T variant="caption">{formatRelative(n.createdAt)}</T>
      </View>
    </Pressable>
  )
}

export function TaskRow({ task }: { task: TaskDto }) {
  const actionable = !task.done && !task.lockedUntilPhase && !!task.route
  const body = (
    <View style={[s.row, task.lockedUntilPhase ? { opacity: 0.6 } : null]}>
      <Icon
        name={task.done ? 'check-circle' : task.lockedUntilPhase ? 'lock-outline' : 'star-four-points'}
        size={22}
        color={task.done ? colors.success : task.lockedUntilPhase ? colors.textMuted : colors.gold}
      />
      <View style={{ flex: 1, gap: 2 }}>
        <T variant="body" style={{ fontFamily: fonts.medium, fontSize: 14, textDecorationLine: task.done ? 'line-through' : 'none', color: task.done ? colors.textSecondary : colors.text }}>
          {task.title}
        </T>
        <T variant="caption">{task.text}</T>
      </View>
      {task.lockedUntilPhase ? <PhaseBadge phase={task.lockedUntilPhase} /> : actionable ? <Icon name="chevron-right" color={colors.gold} /> : null}
    </View>
  )
  if (!actionable) return <View testID={`task-${task.id}`}>{body}</View>
  return (
    <Pressable onPress={() => router.push(task.route as never)} accessibilityRole="button" testID={`task-${task.id}`}>
      {body}
    </Pressable>
  )
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 6 },
  iconBox: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 6, alignSelf: 'flex-start' },
})
