import { router } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { ASSIGNABLE_ROLES, DYNASTY_ROLE_INFO, outranks, type DynastyMemberDto, type DynastyRole, type MyDynastyDto } from '@hanedan/shared'
import { Choice, MemberRow, roleName } from '@/components/Dynasty'
import { Banner, Button, Card, Divider, ErrorState, Loading, Screen, T } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { confirm } from '@/lib/confirm'
import { useApi } from '@/lib/useApi'
import { useSession } from '@/lib/session'
import { space } from '@/theme'

export default function Members() {
  const { data, error, loading, refreshing, reload } = useApi<MyDynastyDto>('/dynasties/mine')
  const [open, setOpen] = useState<string | null>(null)
  const { profile } = useSession()

  if (loading && !data) return <Loading />
  if (error && !data) return <ErrorState message={error} onRetry={reload} />
  if (!data?.dynasty || !data.membership) {
    return (
      <Screen edges={['bottom']}>
        <Banner tone="info" text="Bir hanedanın üyesi değilsin." />
        <Button title="Geri dön" variant="ghost" onPress={() => router.back()} />
      </Screen>
    )
  }
  const { dynasty, membership } = data

  return (
    <Screen edges={['bottom']} testID="members-screen" refreshing={refreshing} onRefresh={reload}>
      <T variant="caption">
        Bir üyeye dokunarak profilini görebilir{membership.permissions.length ? ', yetkin varsa görevini değiştirebilir veya hanedandan çıkarabilirsin' : ''}. Yalnızca kendi rütbenin altındaki üyelere işlem yapılabilir.
      </T>
      <Card>
        {dynasty.members.map((m, i) => {
          const manageable = m.profileId !== profile?.id && (membership.role === 'HEAD' || outranks(membership.role, m.role)) && membership.permissions.some((p) => p === 'ASSIGN_ROLES' || p === 'KICK')
          return (
            <View key={m.profileId}>
              {i > 0 ? <Divider /> : null}
              <MemberRow m={m} active={open === m.profileId} onPress={manageable ? () => setOpen(open === m.profileId ? null : m.profileId) : undefined} testID={`member-${m.username}`} />
              {open === m.profileId ? <MemberActions m={m} myRole={membership.role} perms={membership.permissions} dynastyId={dynasty.id} onDone={() => { setOpen(null); void reload() }} /> : null}
            </View>
          )
        })}
      </Card>
      <T variant="caption">Görev kontenjanları: {ASSIGNABLE_ROLES.filter((r) => r !== 'MEMBER').map((r) => `${DYNASTY_ROLE_INFO[r].name} ${DYNASTY_ROLE_INFO[r].max}`).join(' · ')}</T>
    </Screen>
  )
}

function MemberActions({ m, myRole, perms, dynastyId, onDone }: { m: DynastyMemberDto; myRole: DynastyRole; perms: string[]; dynastyId: string; onDone: () => void }) {
  const roles = ASSIGNABLE_ROLES.filter((r) => outranks(myRole, r))
  const [role, setRole] = useState<DynastyRole>(m.role)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function run(kind: string, fn: () => Promise<unknown>) {
    setBusy(kind)
    setError(null)
    try {
      await fn()
      onDone()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <View style={{ gap: space.md, paddingVertical: space.md }} testID="member-actions">
      {error ? <Banner text={error} /> : null}
      {perms.includes('ASSIGN_ROLES') ? (
        <>
          <T variant="label">Görev</T>
          <Choice options={roles.map((r) => ({ value: r, label: roleName(r) }))} value={role} onChange={setRole} testIDPrefix="role" />
          <Button
            title="Görevi kaydet"
            variant="outline"
            disabled={role === m.role}
            loading={busy === 'role'}
            onPress={() => run('role', () => api.post(`/dynasties/${dynastyId}/members/${m.profileId}/role`, { role }))}
            testID="save-role"
          />
        </>
      ) : null}
      {myRole === 'HEAD' ? (
        <Button
          title="Reisliği devret"
          variant="ghost"
          icon="crown-outline"
          loading={busy === 'head'}
          onPress={async () => {
            if (await confirm('Reisliği devret', `${m.username} hanedanın yeni reisi olacak. Sen Konsül (görev boşsa) ya da üye olarak kalırsın. Bu işlem geri alınamaz; yalnızca yeni reis tekrar devredebilir.`, 'Devret')) {
              await run('head', () => api.post(`/dynasties/${dynastyId}/transfer-head`, { profileId: m.profileId }))
            }
          }}
          testID="transfer-head"
        />
      ) : null}
      {perms.includes('KICK') ? (
        <Button
          title="Hanedandan çıkar"
          variant="danger"
          icon="account-remove-outline"
          loading={busy === 'kick'}
          onPress={async () => {
            if (await confirm('Üyeyi çıkar', `${m.username} hanedandan çıkarılacak.`, 'Çıkar')) {
              await run('kick', () => api.post(`/dynasties/${dynastyId}/members/${m.profileId}/kick`))
            }
          }}
          testID="kick-member"
        />
      ) : null}
    </View>
  )
}
