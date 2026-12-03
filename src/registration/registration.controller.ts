import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/auth.decorators';
import { RegistrationService } from './registration.service';

// ID Registration tablet. Strictly 'registrar': admin and employee tokens are
// refused here, and RolesGuard keeps registrar tokens out of everything else.
@ApiTags('Registration')
@Roles('registrar')
@Controller('registration')
export class RegistrationController {
  constructor(private readonly service: RegistrationService) {}

  @Post('keys')
  @ApiOperation({
    summary: 'Register a car/moto key copy (ID + plate + signature)',
  })
  createKey(@Body() dto: Record<string, unknown>) {
    return this.service.createKey(dto);
  }

  @Get('keys')
  @ApiQuery({
    name: 'q',
    required: false,
    description: 'Name, CIN digits or plate',
  })
  listKeys(@Query('q') q?: string) {
    return this.service.listKeys(q);
  }

  @Post('stamps')
  @ApiOperation({ summary: 'Register a stamp for a walk-in client' })
  createStamp(@Body() dto: Record<string, unknown>) {
    return this.service.createStamp(dto);
  }

  @Get('stamps')
  @ApiQuery({ name: 'q', required: false })
  listStamps(@Query('q') q?: string) {
    return this.service.listStamps(q);
  }

  @Post('associes')
  @ApiOperation({ summary: 'Create a regular stamp partner (associé)' })
  createAssocie(@Body() dto: Record<string, unknown>) {
    return this.service.createAssocie(dto);
  }

  @Get('associes')
  listAssocies() {
    return this.service.listAssocies();
  }

  @Post('associes/:id/stamps')
  @ApiOperation({
    summary: 'Add one document + 1..n stamp images for an associé',
  })
  addAssocieStamps(
    @Param('id') id: string,
    @Body() dto: Record<string, unknown>,
  ) {
    return this.service.addAssocieStamps(id, dto);
  }

  @Get('associes/:id/stamps')
  listAssocieStamps(@Param('id') id: string) {
    return this.service.listAssocieStamps(id);
  }
}
