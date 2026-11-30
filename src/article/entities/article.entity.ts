// src/modules/article/article.schema.ts
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, HydratedDocument, Types } from 'mongoose';
import { Provider } from 'src/provider/entities/provider.entity';
import { Category } from 'src/category/entities/category.entity';
import { SubCategory } from 'src/sub-category/entities/sub-category.entity';
export type ArticleDocument = HydratedDocument<Article>;

@Schema({ timestamps: true })
export class Article {
  // Storage location, one of the managed LOCATION options (see inventory-items).
  @Prop({ trim: true, index: true })
  emplacement?: string;

  // The article's identifier everywhere (lists, POS, search), e.g. "UL12".
  // Replaces the former `name` field; unique per sub-category (see ArticleService).
  // Articles are grouped by sub-category (e.g. Pile › Maxell → 2032, 2025…).
  @Prop({ required: true, trim: true, index: true })
  reference: string;

  // Brand shown as "Marque" (free text, e.g. Trodat, Maxell). Old articles may
  // still hold it in the former `family` field; the client falls back to it.
  @Prop({ trim: true, index: true, default: '' })
  marque?: string;

  @Prop({ required: true })
  purchasePrice: number;

  @Prop({ required: true })
  sellingPrice: number;

  @Prop({ default: 0 })
  stockQuantity: number;

  @Prop({ default: 0 })
  shopQuantity: number;

  @Prop({ type: Types.ObjectId, ref: Provider.name })
  fournisseur?: Provider;

  // Dynamic, admin-managed classification (new). Optional and additive — the
  // legacy `type` string below is kept for backward compatibility and POS
  // grouping, so existing articles without a category keep working.
  @Prop({ type: Types.ObjectId, ref: Category.name, default: null })
  category?: Category;

  @Prop({ type: Types.ObjectId, ref: SubCategory.name, default: null })
  subCategory?: SubCategory;

  @Prop({
    // enum: ['key', 'keychain', 'stamp', 'carKeys', 'remote', 'other'],
    // default: 'key',
  })
  type: string;

  // Admin-toggled flag for the order-service "quick access" banner.
  @Prop({ default: false })
  featured: boolean;

  @Prop({
    // enum: [
    //   '4911',
    //   '4912',
    //   '4913',
    //   'R-30',
    //   'R40',
    //   'dateur',
    //   'RIB',
    //   'rubber',
    //   'other',
    // ],
    // default: 'rubber',
  })
  stamp: string;

  @Prop({
    // enum: [
    //   'universelle-bleu',
    //   'selca-L',
    //   'selca-V',
    //   'somfy',
    //   'sommer',
    //   'nice',
    //   'bennica',
    //   'other',
    // ],
    // default: 'universelle-bleu',
  })
  remote: string;
}

export const ArticleSchema = SchemaFactory.createForClass(Article);
