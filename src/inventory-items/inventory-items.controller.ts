import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/auth.decorators';
import { InventoryItemsService } from './inventory-items.service';
import { InventoryOptionsService } from './inventory-options.service';
import { InventoryOverviewService } from './inventory-overview.service';

// Reads and stock movements: admin + employee. Create / edit / delete: admin.
@ApiTags('Article spéciale')
@Controller('article-speciale')
export class ArticleSpecialeController {
  constructor(private readonly service: InventoryItemsService) {}

  @Get() findAll() { return this.service.findSpeciales(); }
  @Roles('admin') @Post() create(@Body() body: any) { return this.service.createSpeciale(body); }
  @Roles('admin') @Put(':id') update(@Param('id') id: string, @Body() body: any) { return this.service.updateSpeciale(id, body); }
  @Roles('admin') @Delete(':id') remove(@Param('id') id: string) { return this.service.removeSpeciale(id); }
}

@ApiTags('Shop supply')
@Controller('shop-supply')
export class ShopSupplyController {
  constructor(private readonly service: InventoryItemsService) {}

  @Get() findAll(@Query('status') status?: string) { return this.service.findSupplies(status); }
  @Get('worth') worth() { return this.service.worth(); }
  @Patch(':id/move') move(@Param('id') id: string, @Body() body: { quantity: number }) { return this.service.moveSupply(id, body?.quantity); }
  @Patch(':id/adjust') adjust(@Param('id') id: string, @Body() body: { delta: number }) { return this.service.adjustSupply(id, body?.delta); }
  @Roles('admin') @Post() create(@Body() body: any) { return this.service.createSupply(body); }
  @Roles('admin') @Put(':id') update(@Param('id') id: string, @Body() body: any) { return this.service.updateSupply(id, body); }
  @Roles('admin') @Delete(':id') remove(@Param('id') id: string) { return this.service.removeSupply(id); }
}

// Emplacements + categories of speciales / supplies. Anyone logged in reads; admin manages.
@ApiTags('Inventory options')
@Controller('inventory-option')
export class InventoryOptionController {
  constructor(private readonly service: InventoryOptionsService) {}

  @Get() findAll(@Query('type') type: string) { return this.service.findAll(type); }
  @Roles('admin') @Post() create(@Body() body: { type: string; name: string }) { return this.service.create(body); }
  @Roles('admin') @Put(':id') rename(@Param('id') id: string, @Body() body: { name: string }) { return this.service.rename(id, body?.name); }
  @Roles('admin') @Delete(':id') remove(@Param('id') id: string) { return this.service.remove(id); }
}

// Inventory & Shop overview: every emplacement with its articles, speciales and
// supplies and their inventory / shop quantities. Owner only.
@ApiTags('Inventory overview')
@Roles('admin')
@Controller('inventory-overview')
export class InventoryOverviewController {
  constructor(private readonly service: InventoryOverviewService) {}

  @Get() overview() { return this.service.overview(); }
}
