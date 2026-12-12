// Hanedan ekranlarında ortak kullanılan parçalar.
import { router } from 'expo-router'
import { useState, type ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import {
  DYNASTY_ROLE_INFO,
  JOIN_POLICY_INFO,
  formatAkce,
  type DynastyApplicationDto,
  type DynastyDetailDto,
  type DynastyHistoryDto,
  type DynastyInviteDto,
  type DynastyMemberDto,
  type DynastyRole,
  type DynastySummaryDto,
  type JoinPolicy,
  type MembershipHistoryDto,
} from '@hanedan/shared'
import { Emblem } from './Emblem'
import { Badge, Banner, Button, Card, Divider, Icon, T, type IconName } from './ui'
import { api, errorMessage } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { formatDate, formatRelative } from '@/lib/format'
import { colors, fonts, radius, space } from '@/theme'

export const roleName = (r: DynastyRole) => DYNASTY_ROLE_INFO[r].name

export function RoleBadge({ role }: { role: DynastyRole }) {
  return <Badge text={roleName(role)} tone={role === 'HEAD' ? 'gold' : role === 'MEMBER' ? 'muted' : 'success'} />
}

/** Hanedanın üst kartı: arma, ad, slogan, üye sayısı, katılım biçimi. */
export function DynastyHeader({ d, right }: { d: DynastySummaryDto | DynastyDetailDto; right?: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
      <Emblem index={d.emblem} size={64} />
      <View style={{ flex: 1, gap: 4 }}>
        <T variant="title" numberOfLines={2} testID="dynasty-name">
          {d.name}
        </T>
        {d.motto ? (
          <T variant="caption" style={{ color: colors.goldBright, fontStyle: 'italic' }} numberOfLines={2}>
            “{d.motto}”
          </T>
        ) : null}
        <T variant="caption">
          {d.memberCount} üye · {JOIN_POLICY_INFO[d.joinPolicy].name} · Kuruluş {formatDate(d.foundedAt)}
        </T>
      </View>
      {right}
    </View>
  )
}

export function DynastyListRow({ d }: { d: DynastySummaryDto }) {
  return (
    <Pressable onPress={() => router.push(`/hanedan/${d.id}`)} style={s.row} accessibilityRole="button" testID="dynasty-row">
      <Emblem index={d.emblem} size={44} />
      <View style={{ flex: 1, gap: 2 }}>
        <T variant="heading" numberOfLines={1}>
          {d.name}
        </T>
        <T variant="caption" numberOfLines={1}>
          {d.memberCount} üye · Reis: {d.head?.username ?? '—'} · {JOIN_POLICY_INFO[d.joinPolicy].name}
        </T>
      </View>
      <Icon name="chevron-right" color={colors.textMuted} />
    </Pressable>
  )
}

export function MemberRow({ m, onPress, active, testID }: { m: DynastyMemberDto; onPress?: () => void; active?: boolean; testID?: string }) {
  return (
    <Pressable
      onPress={onPress ?? (() => router.push(`/oyuncu/${m.profileId}`))}
      style={[s.row, active && { backgroundColor: colors.goldDim, borderRadius: radius.md, paddingHorizontal: space.sm }]}
      accessibilityRole="button"
      testID={testID ?? 'member-row'}
    >
      <Emblem index={m.avatar} size={40} />
      <View style={{ flex: 1, gap: 2 }}>
        <T variant="body" style={{ fontFamily: fonts.medium }} numberOfLines={1}>
          {m.username}
        </T>
        <T variant="caption">Katılım {formatDate(m.joinedAt)} · Son görülme {formatRelative(m.lastSeenAt)}</T>
      </View>
      <RoleBadge role={m.role} />
    </Pressable>
  )
}

/** Yatay seçim düğmeleri (katılım biçimi, görev vb.). */
export function Choice<V extends string>({
  options,
  value,
  onChange,
  testIDPrefix,
}: {
  options: Array<{ value: V; label: string }>
  value: V
  onChange: (v: V) => void
  testIDPrefix?: string
}) {
  return (
    <View style={s.choices} accessibilityRole="radiogroup">
      {options.map((o) => (
        <Pressable
          key={o.value}
          onPress={() => onChange(o.value)}
          style={[s.choice, value === o.value && s.choiceActive]}
          accessibilityRole="radio"
          accessibilityState={{ checked: value === o.value }}
          testID={testIDPrefix ? `${testIDPrefix}-${o.value}` : undefined}
        >
          <T variant="label" style={{ color: value === o.value ? colors.goldBright : colors.textSecondary }}>
            {o.label}
          </T>
        </Pressable>
      ))}
    </View>
  )
}

export const JOIN_POLICY_OPTIONS = (Object.keys(JOIN_POLICY_INFO) as JoinPolicy[]).map((p) => ({ value: p, label: JOIN_POLICY_INFO[p].name }))

/** Gelen davet / transfer teklifi kartı: kabul ve reddetme gerçekten sunucuya gider. */
export function InviteCard({ inv, onDone }: { inv: DynastyInviteDto; onDone: () => void }) {
  const [busy, setBusy] = useState<'accept' | 'decline' | null>(null)
  const [error, setError] = useState<string | null>(null)
  async function act(kind: 'accept' | 'decline') {
    setBusy(kind)
    setError(null)
    try {
      await api.post(`/dynasties/invites/${inv.id}/${kind}`)
      onDone()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }
  const bonus = BigInt(inv.bonus)
  return (
    <View style={s.box} testID="invite-card">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <Emblem index={inv.dynasty.emblem} size={44} />
        <View style={{ flex: 1, gap: 2 }}>
          <T variant="heading" numberOfLines={1}>
            {inv.dynasty.name}
          </T>
          <T variant="caption">
            {inv.isTransfer ? 'Transfer teklifi' : 'Davet'} · {inv.invitedBy ? `${inv.invitedBy.username} gönderdi` : ''} · {formatRelative(inv.createdAt)}
          </T>
        </View>
        {inv.isTransfer ? <Badge text="Transfer" tone="crimson" /> : null}
      </View>
      <View style={{ gap: 4 }}>
        <T variant="caption" style={{ color: colors.textSecondary }}>
          Teklif edilen görev: {roleName(inv.role)}
          {bonus > 0n ? ` · Katılım primi: ${formatAkce(inv.bonus)}` : ''}
        </T>
        {inv.message ? <T variant="body" style={{ fontSize: 14 }}>“{inv.message}”</T> : null}
        {inv.isTransfer ? (
          <T variant="caption" style={{ color: colors.goldBright }}>
            Kabul edersen mevcut hanedanından ayrılırsın ve sadakatin düşer.
          </T>
        ) : null}
        <T variant="caption">Son geçerlilik: {formatDate(inv.expiresAt)}</T>
      </View>
      {error ? <Banner text={error} /> : null}
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Button title="Kabul et" onPress={() => act('accept')} loading={busy === 'accept'} disabled={!!busy} style={{ flex: 1 }} testID="invite-accept" />
        <Button title="Reddet" variant="ghost" onPress={() => act('decline')} loading={busy === 'decline'} disabled={!!busy} style={{ flex: 1 }} testID="invite-decline" />
      </View>
    </View>
  )
}

export function ApplicationCard({ app, mode, onDone }: { app: DynastyApplicationDto; mode: 'mine' | 'review'; onDone: () => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  async function act(kind: 'approve' | 'reject' | 'cancel') {
    setBusy(kind)
    setError(null)
    try {
      if (kind === 'cancel') await api.del(`/dynasties/applications/${app.id}`)
      else await api.post(`/dynasties/applications/${app.id}/${kind}`)
      onDone()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }
  return (
    <View style={s.box} testID="application-card">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <Emblem index={mode === 'mine' ? app.dynasty.emblem : app.applicant.avatar} size={40} />
        <View style={{ flex: 1, gap: 2 }}>
          <T variant="heading" numberOfLines={1}>
            {mode === 'mine' ? app.dynasty.name : app.applicant.username}
          </T>
          <T variant="caption">
            {mode === 'review' ? `Vatandaş No. ${app.applicant.citizenNo} · Sadakat ${app.applicant.loyalty} · ` : 'Değerlendirme bekliyor · '}
            {formatRelative(app.createdAt)}
          </T>
        </View>
      </View>
      {app.message ? <T variant="body" style={{ fontSize: 14 }}>“{app.message}”</T> : null}
      {error ? <Banner text={error} /> : null}
      {mode === 'mine' ? (
        <Button title="Başvuruyu geri çek" variant="ghost" onPress={() => act('cancel')} loading={busy === 'cancel'} testID="application-cancel" />
      ) : (
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button title="Onayla" onPress={() => act('approve')} loading={busy === 'approve'} disabled={!!busy} style={{ flex: 1 }} testID="application-approve" />
          <Button title="Reddet" variant="danger" onPress={() => act('reject')} loading={busy === 'reject'} disabled={!!busy} style={{ flex: 1 }} testID="application-reject" />
        </View>
      )}
    </View>
  )
}

const HISTORY_ICON: Record<string, IconName> = {
  'dynasty.founded': 'flag-variant',
  'dynasty.member_joined': 'account-plus-outline',
  'dynasty.member_left': 'account-minus-outline',
  'dynasty.member_kicked': 'account-cancel-outline',
  'dynasty.role_changed': 'account-tie-outline',
  'dynasty.head_changed': 'crown-outline',
  'dynasty.transfer_in': 'swap-horizontal',
  'dynasty.transfer_out': 'swap-horizontal',
  'dynasty.deposit': 'cash-plus',
  'dynasty.payout': 'cash-minus',
  'dynasty.updated': 'file-document-edit-outline',
  'dynasty.dissolved': 'flag-remove-outline',
}

export function HistoryRow({ e }: { e: DynastyHistoryDto }) {
  return (
    <View style={s.row} testID="history-row">
      <View style={s.iconBox}>
        <Icon name={HISTORY_ICON[e.kind] ?? 'history'} size={16} color={colors.gold} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <T variant="body" style={{ fontSize: 14 }}>
          {e.title}
        </T>
        <T variant="caption">
          {e.body ? `${e.body} · ` : ''}
          {formatRelative(e.createdAt)}
        </T>
      </View>
    </View>
  )
}

const LEAVE_TEXT: Record<string, string> = { LEFT: 'Ayrıldı', KICKED: 'Çıkarıldı', TRANSFERRED: 'Transfer oldu', DISSOLVED: 'Hanedan dağıldı' }

/** Oyuncunun katıldığı ve ayrıldığı hanedanlar (kalıcı kayıt). */
export function DynastyMemberships({ profileId }: { profileId: string }) {
  const { data, error } = useApi<MembershipHistoryDto[]>(`/dynasties/memberships/${profileId}`)
  return (
    <Card testID="membership-history">
      {error ? <T variant="caption">{error}</T> : null}
      {data && data.length === 0 ? <T variant="caption">Henüz hiçbir hanedana katılmadı.</T> : null}
      {data?.map((m, i) => (
        <View key={`${m.dynasty.id}-${m.joinedAt}`}>
          {i > 0 ? <Divider /> : null}
          <Pressable onPress={() => router.push(`/hanedan/${m.dynasty.id}`)} style={s.row} accessibilityRole="button">
            <Emblem index={m.dynasty.emblem} size={36} />
            <View style={{ flex: 1, gap: 2 }}>
              <T variant="body" style={{ fontSize: 14 }} numberOfLines={1}>
                {m.dynasty.name}
              </T>
              <T variant="caption">
                {roleName(m.role)} · {formatDate(m.joinedAt)}
                {m.leftAt ? ` – ${formatDate(m.leftAt)} (${LEAVE_TEXT[m.leaveReason ?? ''] ?? 'Ayrıldı'})` : ' – bugün'}
              </T>
            </View>
          </Pressable>
        </View>
      ))}
    </Card>
  )
}

/** Hub ekranındaki gezinme satırı. */
export function NavRow({ icon, title, text, onPress, badge, testID }: { icon: IconName; title: string; text: string; onPress: () => void; badge?: number; testID?: string }) {
  return (
    <Pressable onPress={onPress} style={s.row} accessibilityRole="button" testID={testID}>
      <View style={s.iconBox}>
        <Icon name={icon} size={18} color={colors.gold} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <T variant="heading">{title}</T>
        <T variant="caption">{text}</T>
      </View>
      {badge ? <Badge text={String(badge)} tone="crimson" /> : null}
      <Icon name="chevron-right" color={colors.textMuted} />
    </Pressable>
  )
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 8 },
  iconBox: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.goldDim },
  box: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: space.md, gap: space.sm, backgroundColor: colors.surfaceHigh },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  choice: { paddingHorizontal: space.md, paddingVertical: 9, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: 'rgba(255,255,255,0.03)' },
  choiceActive: { borderColor: colors.gold, backgroundColor: colors.goldDim },
})
