import { Controller, Get } from '@nestjs/common'
import { Auth } from '../common/decorators.js'
import type { AuthContext } from '../common/request.js'
import { HomeService } from './home.service.js'

@Controller('home')
export class HomeController {
  constructor(private readonly home: HomeService) {}

  @Get()
  get(@Auth() auth: AuthContext) {
    return this.home.home(auth.userId)
  }
}
