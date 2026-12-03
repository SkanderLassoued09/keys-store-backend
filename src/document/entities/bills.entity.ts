import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export const DOCUMENT_TYPES = ['BL', 'BC', 'FACTURE', 'DEVIS'] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

// A tracked business document (bon de livraison, bon de commande, facture)
// attached to exactly one client OR one supplier, with an optional scanned file.
@Schema({ timestamps: true })
export class Bills extends Document {
  @Prop({ type: String, required: true, enum: DOCUMENT_TYPES })
  type: DocumentType;

  @Prop()
  number: string;

  @Prop({ default: () => new Date() })
  date: Date;

  @Prop({ min: 0 })
  amount: number;

  @Prop()
  notes: string;

  @Prop({ type: Types.ObjectId, ref: 'Client', index: true })
  client: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Provider', index: true })
  provider: Types.ObjectId;

  // ponytail: file stored inline as a base64 data URI (Mongo 16MB doc cap →
  // ~10MB files). Move to disk/S3 storage if files get bigger or numerous.
  @Prop()
  fileName: string;

  @Prop()
  fileData: string;

  // Facture / Devis generated from the shop POS: free-text client (may not be
  // a Client record) and the full printable content so it can be reprinted.
  // Pure documents: they never create work orders or touch stock.
  @Prop({ default: false, index: true })
  generated: boolean;

  @Prop()
  clientName: string;

  @Prop()
  clientMf: string;

  @Prop({ type: Object })
  content: Record<string, any>;
}

export const Billsschema = SchemaFactory.createForClass(Bills);
