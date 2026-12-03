import { ApiProperty } from '@nestjs/swagger';
import { DOCUMENT_TYPES } from '../entities/bills.entity';

export class CreateDocumentDto {
  @ApiProperty({
    enum: DOCUMENT_TYPES,
    description: 'BL, BC, FACTURE or DEVIS',
  })
  type: string;

  @ApiProperty({
    required: false,
    description: 'Document number (e.g. FA-2026-012)',
  })
  number?: string;

  @ApiProperty({ required: false, type: String, format: 'date-time' })
  date?: string;

  @ApiProperty({ required: false, description: 'Amount in TND' })
  amount?: number;

  @ApiProperty({ required: false })
  notes?: string;

  @ApiProperty({
    required: false,
    description: 'Client ID (set client OR provider)',
  })
  client?: string;

  @ApiProperty({
    required: false,
    description: 'Supplier ID (set client OR provider)',
  })
  provider?: string;

  @ApiProperty({ required: false })
  fileName?: string;

  @ApiProperty({ required: false, description: 'File as a base64 data URI' })
  fileData?: string;

  @ApiProperty({
    required: false,
    description: 'Generated Facture/Devis: client name (free text)',
  })
  clientName?: string;

  @ApiProperty({ required: false, description: 'Client matricule fiscal' })
  clientMf?: string;

  @ApiProperty({
    required: false,
    description:
      'Generated Facture/Devis printable content (lines, tax mode, totals…)',
  })
  content?: Record<string, any>;
}
