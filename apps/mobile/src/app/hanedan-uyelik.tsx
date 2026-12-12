import { router } from 'expo-router'
import { useState } from 'react'
import { KeyboardAvoidingView, Platform, View } from 'react-native'
import {
  ASSIGNABLE_ROLES,
  fieldErrors,
  formatAkce,
  inviteSchema,
  outranks,
  type DynastyApplicationDto,
  type DynastyInviteDto,
  type DynastyRole,
  type MyDynastyDto,
} from '@hanedan/shared'
import { ApplicationCard, Choice, roleName } from '@/components/Dynasty'
import { Emblem } from '@/components/Emblem'
import { Badge, Banner, Button, Card, Divider, EmptyState, ErrorState, Field, Loading, Screen, SectionHeader, T } from '@/components/ui'
import { ApiError, api, errorMessage } from '@/lib/api'
import { formatDate } from '@/lib/format'
import { useApi } from '@/lib/useApi'
import { space } from '@/theme'

export default function Membership() {
  const mine = useApi<MyDynastyDto>('/dynasties/mine')
  const did = mine.data?.dynasty?.id
  const perms = mine.data?.membership?.permissions ?? []
  const invites = useApi<DynastyInviteDto[]>(did && perms.includes('INVITE') ? `/dynasties/${did}/invites` : null)
  const apps = useApi<DynastyApplicationDto[]>(did && perms.includes('MANAGE_APPLICATIONS') ? `/dynasties/${did}/applications` : null)

  if (mine.loading && !mine.data) return <Loading />
  if (mine.error && !mine.data) return <ErrorState message={mine.error} onRetry={mine.reload} />
  if (!mine.data?.dynasty || !mine.data.membership) {
    return (
      <Screen edges={['bottom']}>
        <Banner tone="info" text="Bir hanedanın üyesi değilsin." />
        <Button title="Geri dön" variant="ghost" onPress={() => router.back()} />
      </Screen>
    )
  }
  const { dynasty, membership } = mine.data
  const refresh = () => {
    void mine.reload()
    void invites.reload()
    void apps.reload()
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges={['bottom']} testID="membership-screen" refreshing={mine.refreshing} onRefresh={refresh}>
        {perms.includes('MANAGE_APPLICATIONS') ? (
          <>
            <SectionHeader title={`Başvurular (${apps.data?.length ?? 0})`} />
            {apps.data?.length ? (
              apps.data.map((a) => <ApplicationCard key={a.id} app={a} mode="review" onDone={refresh} />)
            ) : (
              <Card>
                <EmptyState icon="inbox-outline" title="Bekleyen başvuru yok" text={dynasty.joinPolicy === 'INVITE_ONLY' ? 'Hanedan yalnızca davetle üye kabul ediyor.' : dynasty.joinPolicy === 'OPEN' ? 'Hanedan açık; vatandaşlar doğrudan katılıyor.' : undefined} />
              </Card>
            )}
          </>
        ) : null}

        {perms.includes('INVITE') ? (
          <>
            <InviteForm dynastyId={dynasty.id} myRole={membership.role} canRole={perms.includes('ASSIGN_ROLES')} canBonus={perms.includes('OFFER_BONUS')} treasury={membership.treasury.balance} onDone={refresh} />
            <SectionHeader title={`Bekleyen davetler (${invites.data?.length ?? 0})`} />
            <Card>
              {invites.data?.length ? (
                invites.data.map((inv, i) => (
                  <View key={inv.id}>
                    {i > 0 ? <Divider /> : null}
                    <OutgoingInvite inv={inv} onDone={refresh} />
                  </View>
                ))
              ) : (
                <EmptyState icon="email-outline" title="Bekleyen davet yok" />
              )}
            </Card>
          </>
        ) : null}
      </Screen>
    </KeyboardAvoidingView>
  )
}

function InviteForm({ dynastyId, myRole, canRole, canBonus, treasury, onDone }: { dynastyId: string; myRole: DynastyRole; canRole: boolean; canBonus: boolean; treasury: string; onDone: () => void }) {
  const roles = canRole ? ASSIGNABLE_ROLES.filter((r) => outranks(myRole, r)) : (['MEMBER'] as DynastyRole[])
  const [username, setUsername] = useState('')
  const [role, setRole] = useState<DynastyRole>('MEMBER')
  const [bonus, setBonus] = useState('')
  const [message, setMessage] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit() {
    setError(null)
    setOk(null)
    const parsed = inviteSchema.safeParse({ username, role, bonus: bonus ? Number(bonus.replace(/\./g, '')) : 0, message })
    setErrors(parsed.success ? {} : fieldErrors(parsed.error))
    if (!parsed.success) return
    setBusy(true)
    try {
      const inv = await api.post<DynastyInviteDto>(`/dynasties/${dynastyId}/invites`, parsed.data)
      setOk(inv.isTransfer ? `${inv.invitee.username} başka bir hanedanın üyesi; transfer teklifi gönderildi.` : `${inv.invitee.username} davet edildi.`)
      setUsername('')
      setBonus('')
      setMessage('')
      setRole('MEMBER')
      onDone()
    } catch (e) {
      if (e instanceof ApiError && e.fields) setErrors(e.fields)
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card testID="invite-form">
      <T variant="heading">Davet / transfer teklifi gönder</T>
      <T variant="caption">Davet ettiğin vatandaş başka bir hanedanın üyesiyse bu bir transfer teklifi olur; kabul ederse hanedan değiştirir.</T>
      {ok ? <Banner tone="success" text={ok} testID="invite-ok" /> : null}
      {error ? <Banner text={error} testID="invite-error" /> : null}
      <Field label="Oyuncu adı" value={username} onChangeText={setUsername} autoCapitalize="none" maxLength={20} placeholder="ör. Şehzade_Ali" error={errors.username} testID="invite-username" />
      {roles.length > 1 ? (
        <View style={{ gap: space.sm }}>
          <T variant="label">Teklif edilen görev</T>
          <Choice options={roles.map((r) => ({ value: r, label: roleName(r) }))} value={role} onChange={setRole} testIDPrefix="invite-role" />
        </View>
      ) : null}
      {canBonus ? (
        <Field
          label="Katılım primi (isteğe bağlı, ak)"
          value={bonus}
          onChangeText={(v) => setBonus(v.replace(/[^\d.]/g, ''))}
          keyboardType="number-pad"
          placeholder="0"
          error={errors.bonus}
          hint={`Kabul anında kasadan ödenir. Kasa: ${formatAkce(treasury)}`}
          testID="invite-bonus"
        />
      ) : null}
      <Field label="Mesaj (isteğe bağlı)" value={message} onChangeText={setMessage} maxLength={280} multiline error={errors.message} testID="invite-message" />
      <Button title="Gönder" onPress={submit} loading={busy} testID="invite-submit" />
    </Card>
  )
}

function OutgoingInvite({ inv, onDone }: { inv: DynastyInviteDto; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <View style={{ gap: space.sm, paddingVertical: space.sm }} testID="outgoing-invite">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <Emblem index={inv.invitee.avatar} size={36} />
        <View style={{ flex: 1, gap: 2 }}>
          <T variant="heading" numberOfLines={1}>
            {inv.invitee.username}
          </T>
          <T variant="caption">
            {roleName(inv.role)}
            {BigInt(inv.bonus) > 0n ? ` · Prim ${formatAkce(inv.bonus)}` : ''} · Son gün {formatDate(inv.expiresAt)}
          </T>
        </View>
        {inv.isTransfer ? <Badge text="Transfer" tone="crimson" /> : null}
      </View>
      {error ? <Banner text={error} /> : null}
      <Button
        title="Daveti geri çek"
        variant="ghost"
        loading={busy}
        onPress={async () => {
          setBusy(true)
          setError(null)
          try {
            await api.del(`/dynasties/invites/${inv.id}`)
            onDone()
          } catch (e) {
            setError(errorMessage(e))
          } finally {
            setBusy(false)
          }
        }}
        testID="revoke-invite"
      />
    </View>
  )
}
