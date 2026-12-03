import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

// ID Registration (tablet, 'registrar' role). These collections are fully
// independent from Client / Document: proof-of-identity records kept when
// copying car/moto keys or making stamps. Images and signatures are stored
// inline as base64 data URLs (compressed client-side to ~1200px JPEG).

export const ID_TYPES = ['CIN', 'AUTRE'] as const;
export type IdType = (typeof ID_TYPES)[number];
export const PLATE_TYPES = ['TUNISIE', 'AUTRE'] as const;
export type PlateType = (typeof PLATE_TYPES)[number];

@Schema({ timestamps: true, collection: 'key_registrations' })
export class KeyRegistration extends Document {
  @Prop({ type: String, required: true, enum: ID_TYPES })
  idType: IdType;

  @Prop()
  cinLast4: string;

  @Prop()
  otherDocId: string;

  @Prop({ required: true, index: true })
  fullName: string;

  @Prop({ type: String, required: true, enum: PLATE_TYPES })
  plateType: PlateType;

  @Prop()
  plateLeft: string;

  @Prop()
  plateRight: string;

  @Prop()
  plateOther: string;

  @Prop({ required: true })
  signature: string;

  createdAt: Date;
}
export const KeyRegistrationSchema =
  SchemaFactory.createForClass(KeyRegistration);

@Schema({ timestamps: true, collection: 'stamp_registrations' })
export class StampRegistration extends Document {
  @Prop({ type: String, required: true, enum: ID_TYPES })
  idType: IdType;

  @Prop()
  cinLast4: string;

  @Prop()
  otherDocId: string;

  @Prop({ required: true, index: true })
  fullName: string;

  @Prop({ required: true })
  documentImage: string;

  @Prop({ required: true })
  stampImage: string;

  @Prop({ required: true })
  signature: string;

  createdAt: Date;
}
export const StampRegistrationSchema =
  SchemaFactory.createForClass(StampRegistration);

// Regular stamp partner: identity captured once, then many AssocieStamp rows.
@Schema({ timestamps: true, collection: 'associes' })
export class Associe extends Document {
  @Prop({ required: true, index: true })
  fullName: string;

  @Prop({ required: true })
  idImage: string;

  @Prop({ required: true })
  phone: string;

  @Prop({ required: true })
  shopAddress: string;

  @Prop({ required: true })
  signature: string;

  createdAt: Date;
}
export const AssocieSchema = SchemaFactory.createForClass(Associe);

// One client authorisation document + the 1..n stamps made for it.
@Schema({ timestamps: true, collection: 'associe_stamps' })
export class AssocieStamp extends Document {
  @Prop({ type: Types.ObjectId, ref: 'Associe', required: true, index: true })
  associeId: Types.ObjectId;

  @Prop({ required: true })
  documentImage: string;

  @Prop({ type: [String], required: true })
  stampImages: string[];

  createdAt: Date;
}
export const AssocieStampSchema = SchemaFactory.createForClass(AssocieStamp);
