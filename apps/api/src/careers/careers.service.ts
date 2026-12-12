import { Injectable } from '@nestjs/common'
import {
  CONTRACT_END_INFO,
  JOB_OFFER_TTL_DAYS,
  MAX_ACTIVE_EMPLOYEES_PER_EMPLOYER,
  MAX_OPEN_LISTINGS_PER_EMPLOYER,
  MAX_PENDING_JOB_APPLICATIONS,
  OCCUPATION_INFO,
  REVIEW_MIN_CONTRACT_HOURS,
  dynastyCan,
  formatAkce,
  type CareerEventDto,
  type CareerHistoryEntryDto,
  type ContractDto,
  type CreateListingInput,
  type DynastyRole,
  type EmployerDashboardDto,
  type EmployerRefDto,
  type EmployerReviewDto,
  type EmployerType,
  type JobApplicationDto,
  type JobListingDto,
  type MyCareerDto,
  type Occupation,
  type PromoteInput,
  type PublicCareerDto,
} from '@hanedan/shared'
import { PrismaService, type Tx } from '../core/prisma.service.js'
import { AuditService } from '../core/audit.service.js'
import { Errors } from '../common/app-exception.js'
import { isUniqueViolation } from '../common/db-errors.js'
import type { ClientInfo } from '../common/request.js'
import { NotificationsService } from '../notifications/notifications.service.js'
import { WorldService } from '../world/world.service.js'
import { SeasonsService } from '../seasons/seasons.service.js'
import { PlayersService } from '../players/players.service.js'
import { PayrollService, PERIOD_MS } from './payroll.service.js'
import type { EmploymentContract, JobListing, PlayerProfile } from '../generated/prisma/client.js'

const conflict = Errors.conflict
const occ = (o: Occupation) => OCCUPATION_INFO[o].name

type EmployerKey = { employerType: EmployerType; employerPlayerId: string | null; employerDynastyId: string | null; employerCompanyId: string | null }
const employerId = (e: EmployerKey) => (e.employerType === 'PLAYER' ? e.employerPlayerId! : e.employerType === 'DYNASTY' ? e.employerDynastyId! : e.employerCompanyId!)
const employerWhere = (e: EmployerKey) =>
  e.employerType === 'PLAYER' ? { employerPlayerId: e.employerPlayerId! } : e.employerType === 'DYNASTY' ? { employerDynastyId: e.employerDynastyId! } : { employerCompanyId: e.employerCompanyId! }

/**
 * KARİYER SİSTEMİ — iş ilanları, başvurular, teklif/işe alım, sözleşmeler, terfi, ayrılma, değerlendirme.
 * İşveren: oyuncunun kendisi ya da işe alım (HIRE) yetkisi olduğu hanedan. Yetkiler her istekte veritabanından denetlenir.
 */
@Injectable()
export class CareersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payroll: PayrollService,
    private readonly notifications: NotificationsService,
    private readonly world: WorldService,
    private readonly seasons: SeasonsService,
    private readonly players: PlayersService,
    private readonly audit: AuditService,
  ) {}

  // ---------------------------------------------------------------------------
  // Yetki ve yardımcılar
  // ---------------------------------------------------------------------------

  /** Oyuncu bu işveren adına işlem yapabilir mi? (kendisi ya da hanedanda HIRE yetkisi) */
  private async canManage(db: Tx | PrismaService, actorId: string, e: EmployerKey) {
    if (e.employerType === 'PLAYER') return e.employerPlayerId === actorId
    if (e.employerType === 'COMPANY') {
      return (await db.companyOfficer.count({ where: { companyId: e.employerCompanyId!, playerId: actorId, company: { status: 'ACTIVE' } } })) > 0
    }
    const m = await db.dynastyMember.findFirst({
      where: { dynastyId: e.employerDynastyId!, playerId: actorId, leftAt: null, dynasty: { status: 'ACTIVE' } },
      select: { role: true },
    })
    return !!m && dynastyCan(m.role as DynastyRole, 'HIRE')
  }

  private async requireManage(db: Tx | PrismaService, actorId: string, e: EmployerKey) {
    if (!(await this.canManage(db, actorId, e))) throw Errors.forbidden('Bu işveren adına işlem yapma yetkiniz yok.')
  }

  private async isCeo(db: Tx | PrismaService, companyId: string, playerId: string) {
    return (await db.companyOfficer.count({ where: { companyId, playerId, role: 'CEO' } })) > 0
  }

  private async lockPlayer(tx: Tx, id: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'hanedan:player:' + id}))`
  }

  private async lockListing(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM job_listings WHERE id = ${id}::uuid FOR UPDATE`
    const l = await tx.jobListing.findUnique({ where: { id } })
    if (!l) throw Errors.notFound('İlan bulunamadı.')
    return l
  }

  private async lockContract(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM employment_contracts WHERE id = ${id}::uuid FOR UPDATE`
    const c = await tx.employmentContract.findUnique({ where: { id } })
    if (!c) throw Errors.notFound('Sözleşme bulunamadı.')
    return c
  }

  /** İşveren kimlikleri için ad, arma ve puan bilgisi (toplu). */
  private async employerRefs(keys: EmployerKey[]): Promise<Map<string, EmployerRefDto>> {
    const playerIds = [...new Set(keys.filter((k) => k.employerType === 'PLAYER').map((k) => k.employerPlayerId!))]
    const dynastyIds = [...new Set(keys.filter((k) => k.employerType === 'DYNASTY').map((k) => k.employerDynastyId!))]
    const companyIds = [...new Set(keys.filter((k) => k.employerType === 'COMPANY').map((k) => k.employerCompanyId!))]
    const [companies, cRatings] = await Promise.all([
      companyIds.length ? this.prisma.company.findMany({ where: { id: { in: companyIds } }, select: { id: true, name: true } }) : [],
      companyIds.length ? this.prisma.employerReview.groupBy({ by: ['employerCompanyId'], where: { employerCompanyId: { in: companyIds } }, _avg: { rating: true }, _count: true }) : [],
    ])
    const [players, dynasties, pRatings, dRatings] = await Promise.all([
      playerIds.length ? this.prisma.playerProfile.findMany({ where: { id: { in: playerIds } }, select: { id: true, username: true, avatar: true } }) : [],
      dynastyIds.length ? this.prisma.dynasty.findMany({ where: { id: { in: dynastyIds } }, select: { id: true, name: true, emblem: true } }) : [],
      playerIds.length ? this.prisma.employerReview.groupBy({ by: ['employerPlayerId'], where: { employerPlayerId: { in: playerIds } }, _avg: { rating: true }, _count: true }) : [],
      dynastyIds.length ? this.prisma.employerReview.groupBy({ by: ['employerDynastyId'], where: { employerDynastyId: { in: dynastyIds } }, _avg: { rating: true }, _count: true }) : [],
    ])
    const out = new Map<string, EmployerRefDto>()
    const round = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10)
    for (const p of players) {
      const r = pRatings.find((x) => x.employerPlayerId === p.id)
      out.set(p.id, { type: 'PLAYER', id: p.id, name: p.username, emblem: p.avatar, rating: round(r?._avg.rating ?? null), reviewCount: r?._count ?? 0 })
    }
    for (const d of dynasties) {
      const r = dRatings.find((x) => x.employerDynastyId === d.id)
      out.set(d.id, { type: 'DYNASTY', id: d.id, name: d.name, emblem: d.emblem, rating: round(r?._avg.rating ?? null), reviewCount: r?._count ?? 0 })
    }
    for (const c of companies) {
      const r = cRatings.find((x) => x.employerCompanyId === c.id)
      out.set(c.id, { type: 'COMPANY', id: c.id, name: c.name, emblem: 0, rating: round(r?._avg.rating ?? null), reviewCount: r?._count ?? 0 })
    }
    return out
  }

  private async expireOffers() {
    await this.prisma.jobApplication.updateMany({ where: { status: 'OFFERED', offerExpiresAt: { lte: new Date() } }, data: { status: 'EXPIRED' } })
  }

  private async history(tx: Tx, actor: PlayerProfile, kind: string, title: string, body: string, dynastyId: string | null = null) {
    const season = await this.seasons.current()
    await this.world.record({ kind, title, body, actorProfileId: actor.id, seasonId: season.id, dynastyId, isPublic: true }, tx)
  }

  // ---------------------------------------------------------------------------
  // İlanlar
  // ---------------------------------------------------------------------------

  async createListing(userId: string, input: Required<CreateListingInput>, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    const e: EmployerKey =
      input.employerType === 'PLAYER'
        ? { employerType: 'PLAYER', employerPlayerId: actor.id, employerDynastyId: null, employerCompanyId: null }
        : input.employerType === 'DYNASTY'
          ? { employerType: 'DYNASTY', employerPlayerId: null, employerDynastyId: input.dynastyId!, employerCompanyId: null }
          : { employerType: 'COMPANY', employerPlayerId: null, employerDynastyId: null, employerCompanyId: input.companyId! }
    const id = await this.prisma.$transaction(async (tx) => {
      if (e.employerType === 'DYNASTY') {
        await tx.$queryRaw`SELECT id FROM dynasties WHERE id = ${e.employerDynastyId}::uuid FOR UPDATE`
        await this.requireManage(tx, actor.id, e)
      }
      if (e.employerType === 'COMPANY') {
        await tx.$queryRaw`SELECT id FROM companies WHERE id = ${e.employerCompanyId}::uuid FOR UPDATE`
        await this.requireManage(tx, actor.id, e)
      }
      const open = await tx.jobListing.count({ where: { ...employerWhere(e), status: 'OPEN' } })
      if (open >= MAX_OPEN_LISTINGS_PER_EMPLOYER) throw conflict('TOO_MANY_LISTINGS', `Bir işverenin en fazla ${MAX_OPEN_LISTINGS_PER_EMPLOYER} açık ilanı olabilir.`)
      const l = await tx.jobListing.create({
        data: {
          ...e,
          createdById: actor.id,
          occupation: input.occupation,
          title: input.title,
          description: input.description,
          dailySalary: BigInt(input.dailySalary),
          openings: input.openings,
          durationDays: input.durationDays,
        },
      })
      await this.audit.write({ actorUserId: userId, action: 'career.listing_create', targetType: 'job_listing', targetId: l.id, client, meta: { employerType: e.employerType, salary: input.dailySalary } }, tx)
      return l.id
    })
    return this.listing(userId, id)
  }

  async closeListing(userId: string, listingId: string, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const l = await this.lockListing(tx, listingId)
      await this.requireManage(tx, actor.id, l)
      if (l.status !== 'OPEN') throw conflict('LISTING_CLOSED', 'Bu ilan zaten kapalı.')
      await tx.jobListing.update({ where: { id: l.id }, data: { status: 'CLOSED', closedAt: new Date() } })
      const open = await tx.jobApplication.findMany({ where: { listingId: l.id, status: { in: ['PENDING', 'OFFERED'] } }, include: { applicant: { select: { userId: true } } } })
      await tx.jobApplication.updateMany({ where: { listingId: l.id, status: { in: ['PENDING', 'OFFERED'] } }, data: { status: 'EXPIRED', decidedAt: new Date() } })
      for (const a of open) {
        await this.notifications.notify({ userId: a.applicant.userId, kind: 'career.listing_closed', title: 'Başvurduğun ilan kapandı', body: `“${l.title}” ilanı işveren tarafından kapatıldı.`, data: { listingId: l.id } }, tx)
      }
      await this.audit.write({ actorUserId: userId, action: 'career.listing_close', targetType: 'job_listing', targetId: l.id, client }, tx)
    })
    return this.listing(userId, listingId)
  }

  private async listingDtos(viewerId: string, rows: JobListing[]): Promise<JobListingDto[]> {
    const refs = await this.employerRefs(rows)
    const ids = rows.map((r) => r.id)
    const [mine, creators] = await Promise.all([
      ids.length ? this.prisma.jobApplication.findMany({ where: { listingId: { in: ids }, applicantId: viewerId }, orderBy: { createdAt: 'desc' }, select: { id: true, listingId: true, status: true } }) : [],
      this.prisma.playerProfile.findMany({ where: { id: { in: rows.map((r) => r.createdById).filter((x): x is string => !!x) } }, select: { id: true, username: true } }),
    ])
    const out: JobListingDto[] = []
    for (const r of rows) {
      const canManage = await this.canManage(this.prisma, viewerId, r)
      const my = mine.find((m) => m.listingId === r.id)
      out.push({
        id: r.id,
        employer: refs.get(employerId(r))!,
        occupation: r.occupation,
        title: r.title,
        description: r.description,
        dailySalary: r.dailySalary.toString(),
        openings: r.openings,
        filled: r.filled,
        durationDays: r.durationDays,
        status: r.status,
        createdBy: creators.find((c) => c.id === r.createdById) ?? null,
        createdAt: r.createdAt.toISOString(),
        myApplication: my ? { id: my.id, status: my.status } : null,
        canManage,
        pendingApplications: canManage ? await this.prisma.jobApplication.count({ where: { listingId: r.id, status: 'PENDING' } }) : null,
      })
    }
    return out
  }

  async listings(userId: string, q: { limit: number; offset: number; occupation?: Occupation; q?: string }) {
    const viewer = await this.players.requireProfile(userId)
    const rows = await this.prisma.jobListing.findMany({
      where: {
        status: 'OPEN',
        ...(q.occupation ? { occupation: q.occupation } : {}),
        ...(q.q ? { title: { contains: q.q, mode: 'insensitive' as const } } : {}),
      },
      orderBy: [{ dailySalary: 'desc' }, { createdAt: 'desc' }],
      skip: q.offset,
      take: q.limit,
    })
    return this.listingDtos(viewer.id, rows)
  }

  async listing(userId: string, id: string) {
    const viewer = await this.players.requireProfile(userId)
    const r = await this.prisma.jobListing.findUnique({ where: { id } })
    if (!r) throw Errors.notFound('İlan bulunamadı.')
    return (await this.listingDtos(viewer.id, [r]))[0]!
  }

  // ---------------------------------------------------------------------------
  // Başvurular ve işe alım
  // ---------------------------------------------------------------------------

  async apply(userId: string, listingId: string, message: string, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    const id = await this.prisma.$transaction(async (tx) => {
      await this.lockPlayer(tx, actor.id)
      const l = await tx.jobListing.findUnique({ where: { id: listingId } })
      if (!l) throw Errors.notFound('İlan bulunamadı.')
      if (l.status !== 'OPEN') throw conflict('LISTING_CLOSED', 'Bu ilan artık başvuru kabul etmiyor.')
      if (l.employerType === 'PLAYER' && l.employerPlayerId === actor.id) throw Errors.badRequest('OWN_LISTING', 'Kendi ilanınıza başvuramazsınız.')
      if (l.employerType === 'COMPANY' && (await this.isCeo(tx, l.employerCompanyId!, actor.id))) throw Errors.badRequest('OWN_LISTING', 'Genel müdürü olduğunuz şirketin ilanına başvuramazsınız.')
      const pending = await tx.jobApplication.count({ where: { applicantId: actor.id, status: { in: ['PENDING', 'OFFERED'] } } })
      if (pending >= MAX_PENDING_JOB_APPLICATIONS) throw conflict('TOO_MANY_APPLICATIONS', `Aynı anda en fazla ${MAX_PENDING_JOB_APPLICATIONS} açık iş başvurunuz olabilir.`)
      let app
      try {
        app = await tx.jobApplication.create({ data: { listingId: l.id, applicantId: actor.id, message } })
      } catch (e) {
        if (isUniqueViolation(e)) throw conflict('ALREADY_APPLIED', 'Bu ilana zaten açık bir başvurunuz var.')
        throw e
      }
      await this.payroll.notifyEmployer(tx, l, { kind: 'career.application', title: 'Yeni iş başvurusu', body: `${actor.username}, “${l.title}” ilanına başvurdu.`, data: { listingId: l.id, applicationId: app.id } })
      await this.audit.write({ actorUserId: userId, action: 'career.apply', targetType: 'job_listing', targetId: l.id, client }, tx)
      return app.id
    })
    return this.applicationDto(id)
  }

  async listingApplications(userId: string, listingId: string): Promise<JobApplicationDto[]> {
    const actor = await this.players.requireProfile(userId)
    const l = await this.prisma.jobListing.findUnique({ where: { id: listingId } })
    if (!l) throw Errors.notFound('İlan bulunamadı.')
    await this.requireManage(this.prisma, actor.id, l)
    await this.expireOffers()
    const rows = await this.prisma.jobApplication.findMany({ where: { listingId }, orderBy: { createdAt: 'desc' }, take: 100, select: { id: true } })
    return Promise.all(rows.map((r) => this.applicationDto(r.id)))
  }

  /** İşveren değerlendirmesi: başvuruya iş teklifi verir (aday kabul edince sözleşme başlar). */
  async offer(userId: string, applicationId: string, note: string, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const app = await tx.jobApplication.findUnique({ where: { id: applicationId }, include: { applicant: true } })
      if (!app) throw Errors.notFound('Başvuru bulunamadı.')
      const l = await this.lockListing(tx, app.listingId)
      await this.requireManage(tx, actor.id, l)
      if (app.applicantId === actor.id) throw Errors.forbidden('Kendinize iş teklifi veremezsiniz.')
      if (l.status !== 'OPEN') throw conflict('LISTING_CLOSED', 'İlan kapalı; teklif verilemez.')
      if (app.status !== 'PENDING') throw conflict('APPLICATION_CLOSED', 'Bu başvuru değerlendirme aşamasında değil.')
      const expires = new Date(Date.now() + JOB_OFFER_TTL_DAYS * 86_400_000)
      await tx.jobApplication.update({ where: { id: app.id }, data: { status: 'OFFERED', offerNote: note, offerExpiresAt: expires, decidedById: actor.id, decidedAt: new Date() } })
      const employer = await this.payroll.employerName(tx, l)
      await this.notifications.notify(
        {
          userId: app.applicant.userId,
          kind: 'career.offer',
          title: `${employer} sana iş teklif etti`,
          body: `“${l.title}” (${occ(l.occupation)}) — günlük ${formatAkce(l.dailySalary)}. Teklif ${JOB_OFFER_TTL_DAYS} gün geçerli; kabul edersen sözleşmen hemen başlar.${note ? ` Not: ${note}` : ''}`,
          data: { applicationId: app.id },
        },
        tx,
      )
      await this.audit.write({ actorUserId: userId, action: 'career.offer', targetType: 'job_application', targetId: app.id, client }, tx)
    })
    return this.applicationDto(applicationId)
  }

  async reject(userId: string, applicationId: string, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const app = await tx.jobApplication.findUnique({ where: { id: applicationId }, include: { applicant: true, listing: true } })
      if (!app) throw Errors.notFound('Başvuru bulunamadı.')
      await this.requireManage(tx, actor.id, app.listing)
      const r = await tx.jobApplication.updateMany({ where: { id: app.id, status: { in: ['PENDING', 'OFFERED'] } }, data: { status: 'REJECTED', decidedById: actor.id, decidedAt: new Date() } })
      if (!r.count) throw conflict('APPLICATION_CLOSED', 'Bu başvuru artık açık değil.')
      await this.notifications.notify({ userId: app.applicant.userId, kind: 'career.rejected', title: 'İş başvurun sonuçlandı', body: `“${app.listing.title}” başvurun kabul edilmedi.`, data: { applicationId: app.id } }, tx)
      await this.audit.write({ actorUserId: userId, action: 'career.reject', targetType: 'job_application', targetId: app.id, client }, tx)
    })
  }

  async withdraw(userId: string, applicationId: string) {
    const actor = await this.players.requireProfile(userId)
    const r = await this.prisma.jobApplication.updateMany({ where: { id: applicationId, applicantId: actor.id, status: { in: ['PENDING', 'OFFERED'] } }, data: { status: 'WITHDRAWN', decidedAt: new Date() } })
    if (!r.count) throw Errors.notFound('Açık başvuru bulunamadı.')
  }

  async decline(userId: string, applicationId: string) {
    const actor = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const app = await tx.jobApplication.findFirst({ where: { id: applicationId, applicantId: actor.id }, include: { listing: true } })
      if (!app) throw Errors.notFound('Başvuru bulunamadı.')
      const r = await tx.jobApplication.updateMany({ where: { id: app.id, status: 'OFFERED' }, data: { status: 'DECLINED', decidedAt: new Date() } })
      if (!r.count) throw conflict('NO_OFFER', 'Bu başvuruda bekleyen bir teklif yok.')
      await this.payroll.notifyEmployer(tx, app.listing, { kind: 'career.offer_declined', title: 'İş teklifi reddedildi', body: `${actor.username}, “${app.listing.title}” teklifini kabul etmedi.`, data: { listingId: app.listingId } })
    })
  }

  /**
   * Adayın teklifi kabul etmesi = işe alım. Mevcut işi varsa o sözleşme orantılı son maaşla kapanır ("yeni işe geçti").
   * İlan kadrosu, işveren çalışan sınırı ve sözleşme tekliği kilit altında denetlenir.
   */
  async accept(userId: string, applicationId: string, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      await this.lockPlayer(tx, actor.id)
      const app = await tx.jobApplication.findFirst({ where: { id: applicationId, applicantId: actor.id } })
      if (!app) throw Errors.notFound('Başvuru bulunamadı.')
      const l = await this.lockListing(tx, app.listingId)
      if (app.status !== 'OFFERED') throw conflict('NO_OFFER', 'Bu başvuruda bekleyen bir teklif yok.')
      if (app.offerExpiresAt && app.offerExpiresAt <= new Date()) {
        await tx.jobApplication.update({ where: { id: app.id }, data: { status: 'EXPIRED' } })
        throw conflict('OFFER_EXPIRED', 'Bu teklifin süresi dolmuş.')
      }
      if (l.status !== 'OPEN' || l.filled >= l.openings) throw conflict('LISTING_FILLED', 'Bu ilanın kadrosu doldu ya da ilan kapandı.')
      if (l.employerType === 'DYNASTY') {
        const d = await tx.dynasty.findUnique({ where: { id: l.employerDynastyId! }, select: { status: true } })
        if (d?.status !== 'ACTIVE') throw conflict('EMPLOYER_GONE', 'İşveren hanedan dağılmış.')
      }
      if (l.employerType === 'COMPANY') {
        const c = await tx.company.findUnique({ where: { id: l.employerCompanyId! }, select: { status: true } })
        if (c?.status !== 'ACTIVE') throw conflict('EMPLOYER_GONE', 'İşveren şirket kapanmış.')
        if (await this.isCeo(tx, l.employerCompanyId!, actor.id)) throw Errors.badRequest('OWN_LISTING', 'Genel müdürü olduğunuz şirkette çalışan olamazsınız.')
      }
      if (l.employerType === 'PLAYER' && l.employerPlayerId === actor.id) throw Errors.badRequest('OWN_LISTING', 'Kendi işvereniniz olamazsınız.')
      const staff = await tx.employmentContract.count({ where: { ...employerWhere(l), status: 'ACTIVE' } })
      if (staff >= MAX_ACTIVE_EMPLOYEES_PER_EMPLOYER) throw conflict('EMPLOYER_FULL', `Bu işverenin çalışan sınırı (${MAX_ACTIVE_EMPLOYEES_PER_EMPLOYER}) dolu.`)

      const current = await tx.employmentContract.findFirst({ where: { employeeId: actor.id, status: 'ACTIVE' } })
      if (current) {
        const locked = await this.lockContract(tx, current.id)
        if (locked.status === 'ACTIVE') await this.payroll.close(tx, locked, 'REPLACED', `${l.title} pozisyonuna geçti.`, { settle: true })
      }
      const now = new Date()
      let contract: EmploymentContract
      try {
        contract = await tx.employmentContract.create({
          data: {
            listingId: l.id,
            employeeId: actor.id,
            employerType: l.employerType,
            employerPlayerId: l.employerPlayerId,
            employerDynastyId: l.employerDynastyId,
            employerCompanyId: l.employerCompanyId,
            occupation: l.occupation,
            title: l.title,
            dailySalary: l.dailySalary,
            startedAt: now,
            periodStart: now,
            nextPayAt: new Date(now.getTime() + PERIOD_MS),
            endsAt: l.durationDays ? new Date(now.getTime() + l.durationDays * PERIOD_MS) : null,
          },
        })
      } catch (e) {
        if (isUniqueViolation(e)) throw conflict('ALREADY_EMPLOYED', 'Zaten etkin bir iş sözleşmeniz var.')
        throw e
      }
      const filled = l.filled + 1
      await tx.jobListing.update({ where: { id: l.id }, data: { filled, ...(filled >= l.openings ? { status: 'FILLED', closedAt: now } : {}) } })
      if (filled >= l.openings) {
        await tx.jobApplication.updateMany({ where: { listingId: l.id, status: { in: ['PENDING', 'OFFERED'] }, id: { not: app.id } }, data: { status: 'EXPIRED', decidedAt: now } })
      }
      await tx.jobApplication.update({ where: { id: app.id }, data: { status: 'ACCEPTED' } })
      const employer = await this.payroll.employerName(tx, l)
      await this.payroll.event(tx, contract.id, 'HIRED', `${employer} bünyesinde ${l.title} (${occ(l.occupation)}) olarak işe başladı. Günlük maaş ${formatAkce(l.dailySalary)}.`)
      await this.payroll.notifyEmployer(tx, l, { kind: 'career.hired', title: `${actor.username} işe başladı`, body: `${actor.username}, “${l.title}” teklifini kabul etti. İlk maaş 24 saat sonra ödenecek.`, data: { contractId: contract.id } })
      await this.history(tx, actor, 'career.hired', `${actor.username} işe başladı`, `${employer} bünyesinde ${occ(l.occupation)} (${l.title}).`, l.employerDynastyId)
      await this.audit.write({ actorUserId: userId, action: 'career.hire', targetType: 'employment_contract', targetId: contract.id, client, meta: { listingId: l.id, salary: l.dailySalary.toString(), replaced: current?.id ?? null } }, tx)
    })
    return this.me(userId)
  }

  // ---------------------------------------------------------------------------
  // Sözleşme yönetimi
  // ---------------------------------------------------------------------------

  async resign(userId: string, contractId: string, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const c = await this.lockContract(tx, contractId)
      if (c.employeeId !== actor.id) throw Errors.notFound('Sözleşme bulunamadı.')
      if (c.status !== 'ACTIVE') throw conflict('CONTRACT_ENDED', 'Bu sözleşme zaten sona ermiş.')
      await this.payroll.close(tx, c, 'RESIGNED', 'Çalışan istifa etti.', { settle: true })
      await this.audit.write({ actorUserId: userId, action: 'career.resign', targetType: 'employment_contract', targetId: c.id, client }, tx)
    })
    return this.me(userId)
  }

  async fire(userId: string, contractId: string, reason: string, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const c = await this.lockContract(tx, contractId)
      await this.requireManage(tx, actor.id, c)
      if (c.employeeId === actor.id) throw Errors.forbidden('Kendinizi işten çıkaramazsınız; istifa edebilirsiniz.')
      if (c.status !== 'ACTIVE') throw conflict('CONTRACT_ENDED', 'Bu sözleşme zaten sona ermiş.')
      await this.payroll.close(tx, c, 'FIRED', `Gerekçe: ${reason}`, { settle: true })
      await this.audit.write({ actorUserId: userId, action: 'career.fire', targetType: 'employment_contract', targetId: c.id, client, meta: { reason } }, tx)
    })
    return this.contractDto(contractId, actor.id)
  }

  /** Terfi: pozisyon adı değişir ve/veya maaş artar. Maaş tek taraflı düşürülemez. */
  async promote(userId: string, contractId: string, input: PromoteInput, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const c = await this.lockContract(tx, contractId)
      await this.requireManage(tx, actor.id, c)
      if (c.employeeId === actor.id) throw Errors.forbidden('Kendi sözleşmenizde terfi veya zam yapamazsınız.')
      if (c.status !== 'ACTIVE') throw conflict('CONTRACT_ENDED', 'Bu sözleşme sona ermiş.')
      const newSalary = input.dailySalary !== undefined ? BigInt(input.dailySalary) : c.dailySalary
      if (newSalary < c.dailySalary) throw Errors.badRequest('SALARY_DECREASE', 'Maaş tek taraflı düşürülemez; yalnızca zam yapılabilir.', { dailySalary: 'Maaş düşürülemez' })
      const newTitle = input.title ?? c.title
      if (newSalary === c.dailySalary && newTitle === c.title) throw Errors.badRequest('NO_CHANGE', 'Değişiklik yok.')
      await tx.employmentContract.update({ where: { id: c.id }, data: { title: newTitle, dailySalary: newSalary } })
      const parts = [newTitle !== c.title && `${c.title} → ${newTitle}`, newSalary !== c.dailySalary && `günlük maaş ${formatAkce(c.dailySalary)} → ${formatAkce(newSalary)}`].filter(Boolean).join(', ')
      await this.payroll.event(tx, c.id, newTitle !== c.title ? 'PROMOTED' : 'SALARY_RAISED', `Terfi: ${parts}.`)
      const employee = await tx.playerProfile.findUniqueOrThrow({ where: { id: c.employeeId }, select: { userId: true } })
      const employer = await this.payroll.employerName(tx, c)
      await this.notifications.notify({ userId: employee.userId, kind: 'career.promoted', title: newTitle !== c.title ? `Terfi ettin: ${newTitle}` : 'Maaşına zam yapıldı', body: `${employer}: ${parts}.`, data: { contractId: c.id } }, tx)
      await this.audit.write({ actorUserId: userId, action: 'career.promote', targetType: 'employment_contract', targetId: c.id, client, meta: { title: newTitle, salary: newSalary.toString() } }, tx)
    })
    return this.contractDto(contractId, actor.id)
  }

  async review(userId: string, contractId: string, rating: number, comment: string) {
    const actor = await this.players.requireProfile(userId)
    const c = await this.prisma.employmentContract.findUnique({ where: { id: contractId } })
    if (!c || c.employeeId !== actor.id) throw Errors.notFound('Sözleşme bulunamadı.')
    const end = c.endedAt ?? new Date()
    if (end.getTime() - c.startedAt.getTime() < REVIEW_MIN_CONTRACT_HOURS * 3_600_000) {
      throw conflict('REVIEW_TOO_EARLY', `Değerlendirme için sözleşmenin en az ${REVIEW_MIN_CONTRACT_HOURS} saat sürmüş olması gerekir.`)
    }
    try {
      await this.prisma.employerReview.create({
        data: { contractId: c.id, reviewerId: actor.id, employerType: c.employerType, employerPlayerId: c.employerPlayerId, employerDynastyId: c.employerDynastyId, employerCompanyId: c.employerCompanyId, rating, comment },
      })
    } catch (e) {
      if (isUniqueViolation(e)) throw conflict('ALREADY_REVIEWED', 'Bu sözleşme için zaten değerlendirme yaptınız.')
      throw e
    }
    return this.contractDto(contractId, actor.id)
  }

  // ---------------------------------------------------------------------------
  // Okuma
  // ---------------------------------------------------------------------------

  private async contractDtos(rows: EmploymentContract[], viewerId: string): Promise<ContractDto[]> {
    const refs = await this.employerRefs(rows)
    const [employees, reviews] = await Promise.all([
      this.prisma.playerProfile.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.employeeId))] } }, select: { id: true, username: true, avatar: true } }),
      this.prisma.employerReview.findMany({ where: { contractId: { in: rows.map((r) => r.id) } }, select: { contractId: true } }),
    ])
    const reviewed = new Set(reviews.map((r) => r.contractId))
    const out: ContractDto[] = []
    for (const c of rows) {
      const end = c.endedAt ?? new Date()
      out.push({
        id: c.id,
        employer: refs.get(employerId(c))!,
        employee: employees.find((e) => e.id === c.employeeId)!,
        occupation: c.occupation,
        title: c.title,
        dailySalary: c.dailySalary.toString(),
        startedAt: c.startedAt.toISOString(),
        endsAt: c.endsAt?.toISOString() ?? null,
        nextPayAt: c.status === 'ACTIVE' ? c.nextPayAt.toISOString() : null,
        owed: c.owed.toString(),
        missedPayments: c.missedPayments,
        totalPaid: c.totalPaid.toString(),
        status: c.status,
        endedAt: c.endedAt?.toISOString() ?? null,
        endReason: c.endReason,
        canReview: c.employeeId === viewerId && !reviewed.has(c.id) && end.getTime() - c.startedAt.getTime() >= REVIEW_MIN_CONTRACT_HOURS * 3_600_000,
        canManage: c.status === 'ACTIVE' && c.employeeId !== viewerId && (await this.canManage(this.prisma, viewerId, c)),
      })
    }
    return out
  }

  private async contractDto(id: string, viewerId: string) {
    const c = await this.prisma.employmentContract.findUniqueOrThrow({ where: { id } })
    return (await this.contractDtos([c], viewerId))[0]!
  }

  private async applicationDto(id: string): Promise<JobApplicationDto> {
    const a = await this.prisma.jobApplication.findUniqueOrThrow({
      where: { id },
      include: { listing: true, applicant: { select: { id: true, username: true, avatar: true, citizenNo: true, reputation: true } } },
    })
    const refs = await this.employerRefs([a.listing])
    const experienceDays = (await this.experience(a.applicantId)).reduce((s, e) => s + e.days, 0)
    return {
      id: a.id,
      listing: { id: a.listing.id, title: a.listing.title, occupation: a.listing.occupation, dailySalary: a.listing.dailySalary.toString(), durationDays: a.listing.durationDays, employer: refs.get(employerId(a.listing))! },
      applicant: { ...a.applicant, experienceDays },
      message: a.message,
      status: a.status,
      offerNote: a.offerNote,
      offerExpiresAt: a.offerExpiresAt?.toISOString() ?? null,
      createdAt: a.createdAt.toISOString(),
    }
  }

  async me(userId: string): Promise<MyCareerDto> {
    const actor = await this.players.requireProfile(userId)
    await this.expireOffers()
    const [contracts, apps] = await Promise.all([
      this.prisma.employmentContract.findMany({ where: { employeeId: actor.id }, orderBy: { startedAt: 'desc' }, take: 50 }),
      this.prisma.jobApplication.findMany({ where: { applicantId: actor.id }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true } }),
    ])
    const dtos = await this.contractDtos(contracts, actor.id)
    const active = dtos.find((c) => c.status === 'ACTIVE') ?? null
    const events: CareerEventDto[] = active
      ? (await this.prisma.employmentEvent.findMany({ where: { contractId: active.id }, orderBy: { id: 'desc' }, take: 20 })).map((e) => ({
          id: e.id.toString(),
          kind: e.kind as CareerEventDto['kind'],
          text: e.text,
          createdAt: e.createdAt.toISOString(),
        }))
      : []
    return {
      contract: active,
      events,
      applications: await Promise.all(apps.map((a) => this.applicationDto(a.id))),
      history: dtos.filter((c) => c.status === 'ENDED'),
    }
  }

  async employerDashboard(userId: string): Promise<EmployerDashboardDto> {
    const actor = await this.players.requireProfile(userId)
    const employers: EmployerDashboardDto['employers'] = [{ type: 'PLAYER', id: actor.id, name: `${actor.username} (bireysel)` }]
    const m = await this.prisma.dynastyMember.findFirst({ where: { playerId: actor.id, leftAt: null, dynasty: { status: 'ACTIVE' } }, include: { dynasty: true } })
    if (m && dynastyCan(m.role as DynastyRole, 'HIRE')) employers.push({ type: 'DYNASTY', id: m.dynastyId, name: m.dynasty.name })
    const roles = await this.prisma.companyOfficer.findMany({ where: { playerId: actor.id, company: { status: 'ACTIVE' } }, include: { company: { select: { id: true, name: true } } }, orderBy: { appointedAt: 'asc' } })
    for (const r of roles) employers.push({ type: 'COMPANY', id: r.company.id, name: r.company.name })
    const or = employers.map((e) => (e.type === 'PLAYER' ? { employerPlayerId: e.id } : e.type === 'DYNASTY' ? { employerDynastyId: e.id } : { employerCompanyId: e.id }))
    const [listings, contracts] = await Promise.all([
      this.prisma.jobListing.findMany({ where: { OR: or }, orderBy: [{ status: 'asc' }, { createdAt: 'desc' }], take: 50 }),
      this.prisma.employmentContract.findMany({ where: { OR: or, status: 'ACTIVE' }, orderBy: { startedAt: 'asc' } }),
    ])
    return { employers, listings: await this.listingDtos(actor.id, listings), employees: await this.contractDtos(contracts, actor.id) }
  }

  private async experience(profileId: string) {
    const rows = await this.prisma.employmentContract.findMany({ where: { employeeId: profileId }, select: { occupation: true, startedAt: true, endedAt: true } })
    const days = new Map<Occupation, number>()
    for (const r of rows) {
      const ms = (r.endedAt ?? new Date()).getTime() - r.startedAt.getTime()
      days.set(r.occupation, (days.get(r.occupation) ?? 0) + ms / 86_400_000)
    }
    return [...days.entries()].map(([occupation, d]) => ({ occupation, days: Math.floor(d) })).sort((a, b) => b.days - a.days)
  }

  /** Herkese açık kariyer geçmişi (maaşlar gösterilmez). */
  async publicCareer(profileId: string): Promise<PublicCareerDto> {
    const rows = await this.prisma.employmentContract.findMany({ where: { employeeId: profileId }, orderBy: { startedAt: 'desc' }, take: 50 })
    const refs = await this.employerRefs(rows)
    const entries: CareerHistoryEntryDto[] = rows.map((c) => {
      const e = refs.get(employerId(c))!
      return { occupation: c.occupation, title: c.title, employer: { type: e.type, id: e.id, name: e.name }, startedAt: c.startedAt.toISOString(), endedAt: c.endedAt?.toISOString() ?? null, endReason: c.endReason }
    })
    return { current: entries.find((e) => !e.endedAt) ?? null, history: entries.filter((e) => !!e.endedAt), experience: await this.experience(profileId) }
  }

  async reviews(type: EmployerType, id: string): Promise<EmployerReviewDto[]> {
    const rows = await this.prisma.employerReview.findMany({
      where: type === 'PLAYER' ? { employerPlayerId: id } : type === 'DYNASTY' ? { employerDynastyId: id } : { employerCompanyId: id },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: { reviewer: { select: { id: true, username: true, avatar: true } }, contract: { select: { occupation: true, title: true } } },
    })
    return rows.map((r) => ({ id: r.id, rating: r.rating, comment: r.comment, reviewer: r.reviewer, occupation: r.contract.occupation, title: r.contract.title, createdAt: r.createdAt.toISOString() }))
  }
}

export { CONTRACT_END_INFO }
