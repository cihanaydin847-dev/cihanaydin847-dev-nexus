import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common'
import {
  EMPLOYER_TYPES,
  OCCUPATIONS,
  createListingSchema,
  fireSchema,
  jobApplySchema,
  offerSchema,
  promoteSchema,
  reviewSchema,
  type CreateListingInput,
  type EmployerType,
  type Occupation,
  type PromoteInput,
} from '@hanedan/shared'
import { z } from 'zod'
import { Auth } from '../common/decorators.js'
import { ZodPipe } from '../common/zod.pipe.js'
import { clientInfo, type AppRequest, type AuthContext } from '../common/request.js'
import { CareersService } from './careers.service.js'

const uuid = new ParseUUIDPipe()
const listSchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
  occupation: z.enum(OCCUPATIONS).optional(),
  q: z.string().trim().max(60).optional(),
})

/** Kariyer uç noktaları. Tüm yetki ve para kuralları CareersService/PayrollService içinde uygulanır. */
@Controller('careers')
export class CareersController {
  constructor(private readonly careers: CareersService) {}

  // --- okuma -----------------------------------------------------------------

  @Get('me')
  me(@Auth() auth: AuthContext) {
    return this.careers.me(auth.userId)
  }

  @Get('employer')
  employer(@Auth() auth: AuthContext) {
    return this.careers.employerDashboard(auth.userId)
  }

  @Get('listings')
  listings(@Auth() auth: AuthContext, @Query(new ZodPipe(listSchema)) q: { limit: number; offset: number; occupation?: Occupation; q?: string }) {
    return this.careers.listings(auth.userId, q)
  }

  @Get('listings/:id')
  listing(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.careers.listing(auth.userId, id)
  }

  @Get('listings/:id/applications')
  listingApplications(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.careers.listingApplications(auth.userId, id)
  }

  @Get('profile/:profileId')
  publicCareer(@Param('profileId', uuid) profileId: string) {
    return this.careers.publicCareer(profileId)
  }

  @Get('reviews/:type/:id')
  reviews(@Param('type', new ZodPipe(z.enum(EMPLOYER_TYPES))) type: EmployerType, @Param('id', uuid) id: string) {
    return this.careers.reviews(type, id)
  }

  // --- ilanlar -----------------------------------------------------------------

  @Post('listings')
  create(@Auth() auth: AuthContext, @Body(new ZodPipe(createListingSchema)) body: Required<CreateListingInput>, @Req() req: AppRequest) {
    return this.careers.createListing(auth.userId, body, clientInfo(req))
  }

  @Post('listings/:id/close')
  close(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AppRequest) {
    return this.careers.closeListing(auth.userId, id, clientInfo(req))
  }

  // --- başvurular ----------------------------------------------------------------

  @Post('listings/:id/apply')
  apply(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(jobApplySchema)) body: { message: string }, @Req() req: AppRequest) {
    return this.careers.apply(auth.userId, id, body.message, clientInfo(req))
  }

  @Delete('applications/:appId')
  @HttpCode(204)
  async withdraw(@Auth() auth: AuthContext, @Param('appId', uuid) appId: string) {
    await this.careers.withdraw(auth.userId, appId)
  }

  @Post('applications/:appId/offer')
  offer(@Auth() auth: AuthContext, @Param('appId', uuid) appId: string, @Body(new ZodPipe(offerSchema)) body: { note: string }, @Req() req: AppRequest) {
    return this.careers.offer(auth.userId, appId, body.note, clientInfo(req))
  }

  @Post('applications/:appId/reject')
  @HttpCode(204)
  async reject(@Auth() auth: AuthContext, @Param('appId', uuid) appId: string, @Req() req: AppRequest) {
    await this.careers.reject(auth.userId, appId, clientInfo(req))
  }

  @Post('applications/:appId/accept')
  accept(@Auth() auth: AuthContext, @Param('appId', uuid) appId: string, @Req() req: AppRequest) {
    return this.careers.accept(auth.userId, appId, clientInfo(req))
  }

  @Post('applications/:appId/decline')
  @HttpCode(204)
  async decline(@Auth() auth: AuthContext, @Param('appId', uuid) appId: string) {
    await this.careers.decline(auth.userId, appId)
  }

  // --- sözleşmeler -----------------------------------------------------------------

  @Post('contracts/:id/resign')
  resign(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AppRequest) {
    return this.careers.resign(auth.userId, id, clientInfo(req))
  }

  @Post('contracts/:id/fire')
  fire(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(fireSchema)) body: { reason: string }, @Req() req: AppRequest) {
    return this.careers.fire(auth.userId, id, body.reason, clientInfo(req))
  }

  @Post('contracts/:id/promote')
  promote(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(promoteSchema)) body: PromoteInput, @Req() req: AppRequest) {
    return this.careers.promote(auth.userId, id, body, clientInfo(req))
  }

  @Post('contracts/:id/review')
  review(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(reviewSchema)) body: { rating: number; comment: string }) {
    return this.careers.review(auth.userId, id, body.rating, body.comment)
  }
}
