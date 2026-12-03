import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  Associe,
  AssocieSchema,
  AssocieStamp,
  AssocieStampSchema,
  KeyRegistration,
  KeyRegistrationSchema,
  StampRegistration,
  StampRegistrationSchema,
} from './entities/registration.entities';
import { RegistrationController } from './registration.controller';
import { RegistrationService } from './registration.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: KeyRegistration.name, schema: KeyRegistrationSchema },
      { name: StampRegistration.name, schema: StampRegistrationSchema },
      { name: Associe.name, schema: AssocieSchema },
      { name: AssocieStamp.name, schema: AssocieStampSchema },
    ]),
  ],
  controllers: [RegistrationController],
  providers: [RegistrationService],
})
export class RegistrationModule {}
