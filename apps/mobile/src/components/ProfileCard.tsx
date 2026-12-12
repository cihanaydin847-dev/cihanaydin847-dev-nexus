import { router } from 'expo-router'
import { Pressable, View } from 'react-native'
import { COMPANY_ROLE_INFO, OFFICE_END_REASONS, PARTY_ROLE_INFO, type PlayerProfileDto } from '@hanedan/shared'
import { Emblem } from './Emblem'
import { CareerHistory } from './Career'
import { DynastyMemberships } from './Dynasty'
import { Badge, Card, Divider, Row, SectionHeader, T } from './ui'
import { formatDate, formatRelative } from '@/lib/format'
import { colors, space } from '@/theme'

/** Vatandaş kimliği ve güç değerleri (kendi profili ve başkalarının profili için ortak). */
export function ProfileCard({ p, email }: { p: PlayerProfileDto; email?: string }) {
  const online = p.online
  return (
    <>
      <Card gold testID="profile-card">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.lg }}>
          <Emblem index={p.avatar} size={76} />
          <View style={{ flex: 1, gap: 6 }}>
            <T variant="title" numberOfLines={1} testID="profile-username">
              {p.username}
            </T>
            <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
              <Badge text="Vatandaş" />
              <Badge text={online ? 'Çevrimiçi' : `Son görülme ${formatRelative(p.lastSeenAt)}`} tone={online ? 'success' : 'muted'} />
            </View>
          </View>
        </View>
        {p.bio ? (
          <T variant="body" style={{ color: colors.textSecondary, fontSize: 14 }} testID="profile-bio">
            {p.bio}
          </T>
        ) : null}
      </Card>

      <SectionHeader title="Kimlik" />
      <Card>
        <Row label="Vatandaşlık No." value={String(p.citizenNo)} />
        <Divider />
        <Row label="Katılım" value={formatDate(p.joinedAt)} />
        <Divider />
        <Row label="Kariyer süresi" value={`${p.careerDays} gün`} />
        {email ? (
          <>
            <Divider />
            <Row label="E-posta" value={email} />
          </>
        ) : null}
      </Card>

      <SectionHeader title="Güç değerleri" />
      <Card>
        <Row label="Prestij" value={String(p.prestige)} />
        <Divider />
        <Row label="İtibar" value={String(p.reputation)} />
        <Divider />
        <Row label="Sadakat" value={`${p.loyalty}/100`} />
      </Card>

      <SectionHeader title="Bağlılıklar" />
      <Card>
        <Row label="Meslek" value={p.occupation ? `${p.occupation}${p.jobTitle ? ` · ${p.jobTitle}` : ''}` : <Muted text="Çalışmıyor" />} testID="profile-occupation" />
        <Divider />
        <Row label="Çalıştığı kurum" value={p.employer ? p.employer : <Muted text="—" />} testID="profile-employer" />
        <Divider />
        <Row
          label="Hanedan"
          value={
            p.dynasty ? (
              <Pressable onPress={() => router.push(`/hanedan/${p.dynasty!.id}`)} accessibilityRole="link" style={{ flexShrink: 1 }}>
                <T variant="body" style={{ color: colors.goldBright, textAlign: 'right' }} numberOfLines={1}>
                  {p.dynasty.name} · {p.dynasty.roleName}
                </T>
              </Pressable>
            ) : (
              <T variant="body" style={{ color: colors.textMuted }}>Hanedansız</T>
            )
          }
          testID="profile-dynasty"
        />
        <Divider />
        <Row
          label="Siyasi parti"
          value={
            p.party ? (
              <Pressable onPress={() => router.push(`/parti/${p.party!.id}`)} accessibilityRole="link" style={{ flexShrink: 1 }}>
                <T variant="body" style={{ color: colors.goldBright, textAlign: 'right' }} numberOfLines={1}>
                  {p.party.abbreviation} · {PARTY_ROLE_INFO[p.party.role]}
                </T>
              </Pressable>
            ) : (
              <Muted text="Partisiz" />
            )
          }
          testID="profile-party"
        />
      </Card>

      <SectionHeader title="Makamlar" />
      <Card testID="profile-offices">
        {p.offices.length ? (
          p.offices.map((o, i) => (
            <View key={`${o.office}-${o.startedAt}`}>
              {i > 0 ? <Divider /> : null}
              <Row
                label={`${o.name}${o.party ? ` (${o.party})` : ''}`}
                value={o.endedAt ? `${formatDate(o.startedAt)} – ${formatDate(o.endedAt)}${o.endReason ? ` · ${(OFFICE_END_REASONS as Record<string, string>)[o.endReason]}` : ''}` : `Görevde · ${formatDate(o.startedAt)}`}
              />
            </View>
          ))
        ) : (
          <Muted text="Seçilmiş ya da atanmış makamı yok" />
        )}
      </Card>

      <SectionHeader title="Şirketler" />
      <Card testID="profile-companies">
        {p.companies.length ? (
          p.companies.map((c, i) => (
            <View key={c.id}>
              {i > 0 ? <Divider /> : null}
              <Pressable onPress={() => router.push(`/sirket/${c.id}`)} accessibilityRole="link">
                <Row label={c.name} value={[c.role ? COMPANY_ROLE_INFO[c.role] : null, c.percent ? `${c.percent} hisse` : null].filter(Boolean).join(' · ')} />
              </Pressable>
            </View>
          ))
        ) : (
          <Muted text="Şirket ortaklığı ya da yöneticiliği yok" />
        )}
      </Card>

      <SectionHeader title="Kariyer geçmişi" />
      <CareerHistory profileId={p.id} />

      <SectionHeader title="Hanedan geçmişi" />
      <DynastyMemberships profileId={p.id} />
    </>
  )
}

function Muted({ text }: { text: string }) {
  return <T variant="body" style={{ color: colors.textMuted }}>{text}</T>
}
