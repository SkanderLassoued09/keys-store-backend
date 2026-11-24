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

// Managed lists the inventory forms pick from. Items store the option NAME
// (not the id), so renaming an option rewrites it on every item that uses it.
//   LOCATION        → Article.emplacement, ArticleUnique/ShopSupply.emplacements
//   UNIQUE_CATEGORY → ArticleUnique.category
//   SUPPLY_CATEGORY → ShopSupply.category
export const OPTION_TYPES = ['LOCATION', 'UNIQUE_CATEGORY', 'SUPPLY_CATEGORY'] as const;
export type OptionType = (typeof OPTION_TYPES)[number];

@Schema({ timestamps: true })
export class InventoryOption extends Document {
  @Prop({ type: String, required: true, enum: OPTION_TYPES }) type: OptionType;
  @Prop({ required: true, trim: true }) name: string;
}
export const InventoryOptionSchema = SchemaFactory.createForClass(InventoryOption);
InventoryOptionSchema.index({ type: 1, name: 1 }, { unique: true, collation: { locale: 'fr', strength: 2 } });
