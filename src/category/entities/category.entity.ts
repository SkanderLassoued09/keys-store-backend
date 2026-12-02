import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

@Schema({ timestamps: true })
export class Category extends Document {
  @Prop({ required: true })
  name: string;

  // Image URL or base64 data URI for the category thumbnail.
  @Prop()
  image: string;

  @Prop({ default: true })
  active: boolean;

  // Service categories (Car Key Programming, Door Opening, Lock Repair…) are
  // shown as big photo cards in the Shop "Créer Service" panel. Article
  // categories keep classifying articles only.
  @Prop({ default: false, index: true })
  isService: boolean;
}

export const CategorySchema = SchemaFactory.createForClass(Category);
