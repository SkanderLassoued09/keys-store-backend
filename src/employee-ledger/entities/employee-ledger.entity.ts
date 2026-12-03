import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';
import { Employee } from 'src/employee/entities/employee.entity';
import { Article } from 'src/article/entities/article.entity';

// MATERIAL_PURCHASE ("Achat matériel"): the employee buys articles from the
// shop at a custom employee price, several lines per movement (items[]).
// MATERIAL_BORROW / PERSONAL_USE are legacy single-article rows.
export type LedgerType =
  | 'MATERIAL_BORROW'
  | 'PERSONAL_USE'
  | 'SALARY_ADVANCE'
  | 'MATERIAL_PURCHASE';

@Schema({ _id: false })
export class LedgerItem {
  @Prop({ type: Types.ObjectId, ref: 'Article', required: true })
  article: Types.ObjectId;

  @Prop({ default: '' })
  articleLabel: string;

  @Prop({ required: true, min: 1 })
  quantity: number;

  @Prop({ required: true, min: 0 })
  employeePrice: number;

  @Prop({ required: true, min: 0 })
  totalAmount: number;
}
const LedgerItemSchema = SchemaFactory.createForClass(LedgerItem);

@Schema({ timestamps: true })
export class EmployeeLedger extends Document {
  @Prop({ type: Types.ObjectId, ref: 'Employee', required: true })
  employee: Employee;

  @Prop({
    enum: [
      'MATERIAL_BORROW',
      'PERSONAL_USE',
      'SALARY_ADVANCE',
      'MATERIAL_PURCHASE',
    ],
    required: true,
  })
  type: LedgerType;

  // Only set for the stock-affecting types (MATERIAL_BORROW / PERSONAL_USE).
  @Prop({ type: Types.ObjectId, ref: 'Article', default: null })
  article: Article | null;

  @Prop({ default: 0, min: 0 })
  quantity: number;

  // Money value: the article cost for stock movements, or the advance amount
  // for SALARY_ADVANCE.
  @Prop({ default: 0, min: 0 })
  amount: number;

  @Prop({ type: [LedgerItemSchema], default: [] })
  items: LedgerItem[];

  @Prop()
  notes: string;

  @Prop({ default: Date.now })
  date: Date;
}

export const EmployeeLedgerSchema =
  SchemaFactory.createForClass(EmployeeLedger);
