import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Article, ArticleSchema } from '../article/entities/article.entity';
import { ArticleSpecialeController, InventoryOptionController, ShopSupplyController } from './inventory-items.controller';
import { ArticleSpeciale, ArticleSpecialeSchema, InventoryOption, InventoryOptionSchema, ShopSupply, ShopSupplySchema } from './inventory-items.entities';
import { InventoryItemsService } from './inventory-items.service';
import { InventoryOptionsService } from './inventory-options.service';
import { InventoryMigration } from './inventory-migration';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ArticleSpeciale.name, schema: ArticleSpecialeSchema },
      { name: ShopSupply.name, schema: ShopSupplySchema },
      { name: InventoryOption.name, schema: InventoryOptionSchema },
      { name: Article.name, schema: ArticleSchema },
    ]),
  ],
  controllers: [ArticleSpecialeController, ShopSupplyController, InventoryOptionController],
  providers: [InventoryMigration, InventoryItemsService, InventoryOptionsService],
})
export class InventoryItemsModule {}
