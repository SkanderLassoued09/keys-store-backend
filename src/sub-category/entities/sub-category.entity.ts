import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';
import { Category } from 'src/category/entities/category.entity';

@Schema({ timestamps: true })
export class SubCategory extends Document {
  @Prop({ required: true })
  name: string;

  @Prop({ type: Types.ObjectId, ref: 'Category', required: true })
  category: Category;

  @Prop({ default: true })
  active: boolean;

  // Photo shown on every article card of this sub-category in the shop POS
  // (base64 data URL compressed client-side, or an asset URL).
  @Prop({ default: '' })
  image: string;

  // Background colour of this sub-category's POS article cards (hex, e.g.
  // #DBEAFE). Empty = white.
  @Prop({ default: '' })
  color: string;
}

export const SubCategorySchema = SchemaFactory.createForClass(SubCategory);
