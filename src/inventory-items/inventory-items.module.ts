import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ArticleUniqueController, ShopSupplyController } from './inventory-items.controller';
import { ArticleUnique, ArticleUniqueSchema, ShopSupply, ShopSupplySchema } from './inventory-items.entities';
import { InventoryItemsService } from './inventory-items.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ArticleUnique.name, schema: ArticleUniqueSchema },
      { name: ShopSupply.name, schema: ShopSupplySchema },
    ]),
  ],
  controllers: [ArticleUniqueController, ShopSupplyController],
  providers: [InventoryItemsService],
})
export class InventoryItemsModule {}
