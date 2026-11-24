import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Article, ArticleSchema } from '../article/entities/article.entity';
import { ArticleUniqueController, InventoryOptionController, ShopSupplyController } from './inventory-items.controller';
import { ArticleUnique, ArticleUniqueSchema, InventoryOption, InventoryOptionSchema, ShopSupply, ShopSupplySchema } from './inventory-items.entities';
import { InventoryItemsService } from './inventory-items.service';
import { InventoryOptionsService } from './inventory-options.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ArticleUnique.name, schema: ArticleUniqueSchema },
      { name: ShopSupply.name, schema: ShopSupplySchema },
      { name: InventoryOption.name, schema: InventoryOptionSchema },
      { name: Article.name, schema: ArticleSchema },
    ]),
  ],
  controllers: [ArticleUniqueController, ShopSupplyController, InventoryOptionController],
  providers: [InventoryItemsService, InventoryOptionsService],
})
export class InventoryItemsModule {}
