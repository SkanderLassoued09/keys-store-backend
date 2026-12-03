import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiQuery } from '@nestjs/swagger';
import { AnalyticsService } from './analytics.service';
import { Roles } from '../auth/auth.decorators';

@ApiTags('Analytics')
@Roles('admin') // Business intelligence is owner-only, enforced server-side.
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get('employees')
  @ApiOperation({
    summary: 'Aggregated per-employee performance + financial KPIs',
  })
  @ApiQuery({ name: 'startDate', required: false, type: String })
  @ApiQuery({ name: 'endDate', required: false, type: String })
  employees(
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    return this.analyticsService.employees(startDate, endDate);
  }

  @Get('employee-stats')
  @ApiOperation({
    summary:
      'Statistique Employé: per-employee article/service revenue + primes, advances, material purchases, base salary and net remaining for [from, to]',
  })
  @ApiQuery({ name: 'from', required: false, type: String })
  @ApiQuery({ name: 'to', required: false, type: String })
  @ApiQuery({ name: 'employeeId', required: false, type: String })
  employeeStats(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('employeeId') employeeId?: string,
  ) {
    return this.analyticsService.employeeStats(from, to, employeeId);
  }

  @Get('business')
  @ApiOperation({
    summary:
      'Full Business Intelligence dashboard (KPIs, trends, employees, categories, articles, suppliers, returns) for a date range',
  })
  @ApiQuery({ name: 'startDate', required: false, type: String })
  @ApiQuery({ name: 'endDate', required: false, type: String })
  business(
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    return this.analyticsService.business(startDate, endDate);
  }

  // "Statistique Hanout": the simplified owner dashboard. One endpoint, built
  // from small independent widget builders (see AnalyticsService.hanout).
  @Get('hanout')
  @ApiOperation({
    summary:
      'Statistique Hanout: revenue, bénéfice, stock valuation, returns/low stock, trend, top 5',
  })
  @ApiQuery({ name: 'period', required: false, enum: ['today', 'week', 'month'] })
  hanout(@Query('period') period?: string) {
    return this.analyticsService.hanout(period);
  }

  // Monthly employee primes: bénéfice prime − equal share of the month's
  // return losses (floored at 0), paid on the 50/50/100 quarterly cycle.
  @Get('employee-primes')
  @ApiOperation({
    summary:
      'Per-employee monthly prime (gross, retour share, net) and quarterly payout cycle',
  })
  @ApiQuery({ name: 'year', required: false, type: Number })
  @ApiQuery({ name: 'month', required: false, type: Number, description: '1-12' })
  employeePrimes(@Query('year') year?: string, @Query('month') month?: string) {
    return this.analyticsService.employeePrimes(year, month);
  }
}
