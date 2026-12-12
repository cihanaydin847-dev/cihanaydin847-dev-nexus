import { Injectable } from '@nestjs/common'
import type { HomeDto, TaskDto } from '@hanedan/shared'
import { PrismaService } from '../core/prisma.service.js'
import { PlayersService } from '../players/players.service.js'
import { LedgerService } from '../economy/ledger.service.js'
import { NotificationsService } from '../notifications/notifications.service.js'
import { WorldService } from '../world/world.service.js'
import { SeasonsService } from '../seasons/seasons.service.js'
import { MediaService } from '../media/media.service.js'

@Injectable()
export class HomeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly players: PlayersService,
    private readonly ledger: LedgerService,
    private readonly notifications: NotificationsService,
    private readonly world: WorldService,
    private readonly seasons: SeasonsService,
    private readonly media: MediaService,
  ) {}

  async home(userId: string): Promise<HomeDto> {
    const profile = await this.players.requireProfile(userId)
    const account = await this.ledger.mainAccount(profile.id)
    const [season, recentTransactions, notifications, unreadNotifications, agenda, stats, latestNews] = await Promise.all([
      this.seasons.current(),
      this.ledger.statement(account.id, 5),
      this.notifications.list(userId, 5),
      this.notifications.unreadCount(userId),
      this.world.agenda(8),
      this.world.stats(),
      this.media.latest(5),
    ])
    const dto = await this.players.profileDto(profile)
    return {
      profile: dto,
      account: { id: account.id, number: account.number, balance: account.balance.toString() },
      season,
      recentTransactions,
      notifications,
      unreadNotifications,
      agenda,
      latestNews,
      stats,
      tasks: this.tasks(dto.bio, !!dto.dynasty, await this.players.hasEverWorked(profile.id), await this.hasSentTransfer(account.id), await this.ownsCompanyStake(profile.id)),
    }
  }

  /** Aktif görevler oyuncunun gerçek durumundan hesaplanır; henüz geliştirilmemiş adımlar kilitli gösterilir. */
  private async hasSentTransfer(accountId: string) {
    return (await this.prisma.ledgerEntry.count({ where: { accountId, amount: { lt: 0n }, transaction: { type: 'TRANSFER' } } })) > 0
  }

  /** Şirket kurmuş ya da bir şirketin hissesini almış mı? */
  private async ownsCompanyStake(profileId: string) {
    const [founded, held, bought] = await Promise.all([
      this.prisma.company.count({ where: { founderId: profileId } }),
      this.prisma.shareHolding.count({ where: { holderId: profileId } }),
      this.prisma.shareTrade.count({ where: { buyerId: profileId } }),
    ])
    return founded + held + bought > 0
  }

  private tasks(bio: string, inDynasty: boolean, hasWorked: boolean, hasTransferred: boolean, hasCompany: boolean): TaskDto[] {
    return [
      { id: 'citizen', title: 'Vatandaş ol', text: 'Vatandaşlık kaydını tamamla ve başlangıç sermayeni al.', done: true, lockedUntilPhase: null, route: null },
      { id: 'bio', title: 'Kendini tanıt', text: 'Profiline kısa bir biyografi yaz; diğer oyuncular seni tanısın.', done: bio.trim().length > 0, lockedUntilPhase: null, route: '/profil-duzenle' },
      { id: 'dynasty', title: 'Bir hanedana katıl', text: 'Mevcut bir hanedana katıl ya da kuruluş harcını ödeyerek kendi hanedanını kur.', done: inDynasty, lockedUntilPhase: null, route: '/hanedan' },
      { id: 'job', title: 'İlk işine gir', text: 'Oyuncuların açtığı iş ilanlarına başvur ve kariyerine başla.', done: hasWorked, lockedUntilPhase: null, route: '/kariyer' },
      { id: 'transfer', title: 'İlk para transferini yap', text: 'Başka bir vatandaşa banka üzerinden transfer gönder.', done: hasTransferred, lockedUntilPhase: null, route: '/para-gonder' },
      { id: 'company', title: 'Şirket kur ya da ortak ol', text: 'Kendi şirketini kur veya hisse piyasasından bir şirkete ortak ol.', done: hasCompany, lockedUntilPhase: null, route: '/sirketler' },
    ]
  }
}
