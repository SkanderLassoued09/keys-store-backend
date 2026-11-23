import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

// One-of-a-kind look-alike item (home lock, car lock, ignition lock…): tracked
// one by one with its photo. Inventory interface only, never sold from the POS.
@Schema({ timestamps: true })
export class ArticleUnique extends Document {
  @Prop({ required: true, trim: true }) name: string;
  @Prop({ trim: true, index: true }) category: string;
  @Prop() image: string; // base64 data URI, like category images
  @Prop({ default: 0, min: 0 }) price: number;
  @Prop({ type: [String], default: [] }) emplacements: string[];
}
export const ArticleUniqueSchema = SchemaFactory.createForClass(ArticleUnique);

export const SUPPLY_STATUSES = ['INVENTORY', 'SHOP'] as const;
export type SupplyStatus = (typeof SUPPLY_STATUSES)[number];

// Workshop consumable (mèche 2.0mm, 2.5mm…). The same supply can have one row
// in the inventory and one in the shop; moving quantity transfers between them.
@Schema({ timestamps: true })
export class ShopSupply extends Document {
  @Prop({ required: true, trim: true }) name: string;
  @Prop({ trim: true, default: '' }) category: string;
  @Prop({ default: 0, min: 0 }) price: number;
  @Prop({ type: [String], default: [] }) emplacements: string[];
  @Prop({ default: 0, min: 0 }) quantity: number;
  @Prop({ type: String, enum: SUPPLY_STATUSES, default: 'INVENTORY' }) status: SupplyStatus;
}
export const ShopSupplySchema = SchemaFactory.createForClass(ShopSupply);
// One row per (supply, location) so a move can upsert its counterpart safely.
ShopSupplySchema.index({ name: 1, category: 1, status: 1 }, { unique: true });
