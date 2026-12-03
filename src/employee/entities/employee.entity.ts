// src/modules/employee/employee.schema.ts
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';
import { WorkOrder } from 'src/work-order/entities/work-order.entity';

@Schema({ timestamps: true })
export class Employee extends Document {
  @Prop({ required: true })
  firstName: string;

  @Prop({ required: true })
  lastName: string;

  @Prop()
  phone: string;

  @Prop()
  hireDate: Date;

  @Prop()
  salary: number;

  @Prop({ type: [{ type: Types.ObjectId, ref: 'WorkOrder' }] })
  services: WorkOrder[];

  @Prop({ default: true })
  isActive: boolean;

  // Profile photo (base64 data URL) shown on the POS employee picker.
  @Prop({ default: '' })
  image: string;
}

export const EmployeeSchema = SchemaFactory.createForClass(Employee);
