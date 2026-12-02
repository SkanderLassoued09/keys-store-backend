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

  // Brand shown as "Marque" (free text, e.g. Varta, Vinnic). Required on every
  // new article; (reference + marque) is unique inside a sub-category, so
  // "2032 — Varta" and "2032 — Vinnic" can both exist. Legacy rows created
  // before this rule may still have an empty marque: they stay readable and
  // updatable (the requirement only applies to new documents).
  @Prop({
    trim: true,
    index: true,
    default: '',
    required: [
      function (this: any) {
        return !!this?.isNew;
      },
      'La marque est obligatoire.',
    ],
  })
  marque: string;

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

// Lookup index for the (reference + marque) duplicate check. Not unique on
// purpose: category ids are stored as strings on some rows and ObjectIds on
// others, so the real rule (case-insensitive, per sub-category) is enforced in
// ArticleService.assertFreeReferences(); a unique index here could also fail to
// build on legacy duplicates of the shared database.
ArticleSchema.index(
  { reference: 1, marque: 1 },
  { collation: { locale: 'fr', strength: 2 } },
);
