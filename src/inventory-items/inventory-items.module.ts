import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Article, ArticleSchema } from '../article/entities/article.entity';
import {
  ArticleSpecialeController,
  InventoryOptionController,
  InventoryOverviewController,
  ShopSupplyController,
} from './inventory-items.controller';
import { ArticleSpeciale, ArticleSpecialeSchema, InventoryOption, InventoryOptionSchema, ShopSupply, ShopSupplySchema } from './inventory-items.entities';
import { InventoryItemsService } from './inventory-items.service';
import { InventoryOptionsService } from './inventory-options.service';
import { InventoryMigration } from './inventory-migration';
import { InventoryOverviewService } from './inventory-overview.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ArticleSpeciale.name, schema: ArticleSpecialeSchema },
      { name: ShopSupply.name, schema: ShopSupplySchema },
      { name: InventoryOption.name, schema: InventoryOptionSchema },
      { name: Article.name, schema: ArticleSchema },
    ]),
  ],
  controllers: [ArticleSpecialeController, ShopSupplyController, InventoryOptionController, InventoryOverviewController],
  providers: [InventoryMigration, InventoryItemsService, InventoryOptionsService, InventoryOverviewService],
})
export class InventoryItemsModule {}
