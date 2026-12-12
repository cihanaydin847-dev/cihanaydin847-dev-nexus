import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common'
import { createCitizenSchema, updateProfileSchema, usernameSchema, type CreateCitizenInput, type UpdateProfileInput } from '@hanedan/shared'
import { z } from 'zod'
import { Auth } from '../common/decorators.js'
import { ZodPipe } from '../common/zod.pipe.js'
import { clientInfo, type AppRequest, type AuthContext } from '../common/request.js'
import { PlayersService } from './players.service.js'

@Controller('players')
export class PlayersController {
  constructor(private readonly players: PlayersService) {}

  @Get('me')
  me(@Auth() auth: AuthContext) {
    return this.players.me(auth.userId)
  }

  @Post('citizenship')
  citizenship(
    @Auth() auth: AuthContext,
    @Body(new ZodPipe(createCitizenSchema)) body: Required<CreateCitizenInput>,
    @Req() req: AppRequest,
  ) {
    return this.players.createCitizen(auth.userId, body, clientInfo(req))
  }

  @Patch('me')
  update(@Auth() auth: AuthContext, @Body(new ZodPipe(updateProfileSchema)) body: UpdateProfileInput, @Req() req: AppRequest) {
    return this.players.updateProfile(auth.userId, body, clientInfo(req))
  }

  @Get('username-available')
  available(@Query(new ZodPipe(z.object({ username: usernameSchema }))) q: { username: string }) {
    return this.players.usernameAvailable(q.username)
  }

  @Get(':id')
  profile(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.players.publicProfile(id)
  }
}
