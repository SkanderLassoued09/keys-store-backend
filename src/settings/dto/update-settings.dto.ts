import { ApiProperty } from '@nestjs/swagger';

export class UpdateSettingsDto {
  @ApiProperty({
    description:
      'Global commission % applied to services performed by employees',
    required: false,
    default: 0,
  })
  serviceCommissionPercent?: number;

  @ApiProperty({
    description: 'Global commission % applied to every article sale',
    required: false,
    default: 0,
  })
  articleCommissionPercent?: number;

  @ApiProperty({
    description: 'Shop matricule fiscal (printed on factures)',
    required: false,
  })
  shopMf?: string;
}
