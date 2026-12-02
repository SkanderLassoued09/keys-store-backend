// src/modules/service/service.schema.ts
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';
import { Article } from 'src/article/entities/article.entity';
import { Client } from 'src/client/entities/client.entity';
import { Employee } from 'src/employee/entities/employee.entity';

export type WorkOrderEntryType = 'article' | 'service';
export type WorkOrderTransactionType =
  | 'SALE'
  | 'RETURN_REPLACED'
  | 'RETURN_REFUNDED';

@Schema({ timestamps: true })
export class WorkOrder extends Document {
  @Prop({ required: true })
  name: string;

  // Optional: the Shop service form no longer asks for it (kept for history).
  @Prop()
  description: string;

  @Prop({ required: true })
  quantity: number;

  @Prop({ required: true })
  price: number;

  // Optional: the Shop service form no longer asks for it (kept for history).
  @Prop()
  duration: string;

  @Prop()
  category: string;

  @Prop()
  customerName: string;

  // Drives commission rate (1% article / 10% service) and revenue breakdown.
  // Defaulted to 'article' so historical rows behave as articles without backfill.
  @Prop({ enum: ['article', 'service'], default: 'article' })
  entryType: WorkOrderEntryType;

  @Prop({
    enum: ['SALE', 'RETURN_REPLACED', 'RETURN_REFUNDED'],
    default: 'SALE',
  })
  transactionType: WorkOrderTransactionType;

  @Prop({ type: Types.ObjectId, ref: 'Article', default: null })
  article: Article;

  @Prop({ type: Types.ObjectId, ref: 'Employee' })
  employee: Employee;

  @Prop({ type: Types.ObjectId, ref: 'Client' })
  client: Client;

  // Service lifecycle. Article sales ignore this (their outcome is Vendu /
  // Retourné, derived from transactionType/refunded on the frontend).
  @Prop({
    enum: ['pending', 'in-progress', 'done', 'cancelled'],
    default: 'pending',
  })
  status: string;

  // Snapshotted at sale time. For article entries, copied from the parent
  // Article. For service entries, set in the Créer Service modal. Storing
  // both percent and computed prime keeps reports stable if the article's
  // rate is later changed.
  @Prop({ default: 0, min: 0 })
  commissionPercent: number;

  // Prime = bénéfice × commissionPercent / 100 (see WorkOrderService).
  @Prop({ default: 0, min: 0 })
  calculatedPrime: number;

  // Unit purchase price snapshotted at sale time (article lines), so the
  // line's bénéfice stays stable if the article's price changes later.
  @Prop({ default: 0, min: 0 })
  purchasePrice: number;

  // Bénéfice of the line at sale time: (unit selling − unit purchase) × qty
  // for articles, price for services (price is already the line total).
  @Prop({ default: 0 })
  benefice: number;

  @Prop({ default: false })
  refunded: boolean;

  @Prop({ default: null })
  refundedAt: Date;

  @Prop({ default: 0, min: 0 })
  refundedAmount: number;
}

export const WorkOrderSchema = SchemaFactory.createForClass(WorkOrder);
