import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';

// One-time, idempotent data upgrade for the ArticleUnique → ArticleSpeciale rename:
//   - collection articleuniques → articlespeciales (renamed, nothing copied/lost)
//   - price → sellingPrice, purchasePrice defaults to 0, quantity defaults to 1
//   - inventory option type UNIQUE_CATEGORY → SPECIALE_CATEGORY
@Injectable()
export class InventoryMigration implements OnModuleInit {
  private readonly logger = new Logger(InventoryMigration.name);
  constructor(@InjectConnection() private readonly connection: Connection) {}

  async onModuleInit() {
    try {
      const db = this.connection.db!;
      const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name);
      if (names.includes('articleuniques')) {
        if (!names.includes('articlespeciales')) {
          await db.renameCollection('articleuniques', 'articlespeciales');
          this.logger.log('Renamed collection articleuniques -> articlespeciales');
        } else if ((await db.collection('articlespeciales').countDocuments()) === 0) {
          await db.collection('articlespeciales').drop();
          await db.renameCollection('articleuniques', 'articlespeciales');
          this.logger.log('Renamed collection articleuniques -> articlespeciales (replaced empty target)');
        } else {
          this.logger.warn('Both articleuniques and articlespeciales exist: left untouched, merge by hand.');
        }
      }
      const col = db.collection('articlespeciales');
      const a = await col.updateMany(
        { price: { $exists: true }, sellingPrice: { $exists: false } },
        { $rename: { price: 'sellingPrice' } },
      );
      const b = await col.updateMany({ purchasePrice: { $exists: false } }, { $set: { purchasePrice: 0 } });
      const c = await col.updateMany({ quantity: { $exists: false } }, { $set: { quantity: 1 } });
      const d = await db
        .collection('inventoryoptions')
        .updateMany({ type: 'UNIQUE_CATEGORY' }, { $set: { type: 'SPECIALE_CATEGORY' } });
      const n = a.modifiedCount + b.modifiedCount + c.modifiedCount + d.modifiedCount;
      if (n) this.logger.log(`ArticleSpeciale migration: ${n} document update(s)`);
    } catch (e) {
      this.logger.error(`ArticleSpeciale migration failed: ${e}`);
    }
  }
}
