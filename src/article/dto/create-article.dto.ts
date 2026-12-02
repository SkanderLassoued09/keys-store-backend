import { ApiProperty } from '@nestjs/swagger';

export class CreateArticleDto {
  emplacement?: string;

  @ApiProperty({ description: "Article reference (its identifier), e.g. 'UL12'" })
  reference: string;

  @ApiProperty({
    description:
      "Brand ('Marque'), e.g. 'Varta'. Required; (reference + marque) is unique per sub-category.",
  })
  marque: string;

  @ApiProperty({ description: 'Purchase price of the article' })
  purchasePrice: number;

  @ApiProperty({ description: 'Selling price of the article' })
  sellingPrice: number;

  @ApiProperty({ description: 'Stock quantity', required: false, default: 0 })
  stockQuantity?: number;

  @ApiProperty({ description: 'Shop quantity', required: false, default: 0 })
  shopQuantity?: number;

  @ApiProperty({
    description: 'ID of the provider',
    type: String,
    required: false,
  })
  fournisseur?: string;

  @ApiProperty({
    description:
      'Type of article (legacy classification, kept for POS grouping)',
    required: false,
  })
  type?: string;

  @ApiProperty({
    description: 'Dynamic Category ID (new classification)',
    type: String,
    required: false,
  })
  category?: string;

  @ApiProperty({
    description: 'SubCategory ID (child of the selected Category)',
    type: String,
    required: false,
  })
  subCategory?: string;

  @ApiProperty({
    description: 'Pinned for the order-service quick-access banner',
    default: false,
    required: false,
  })
  featured?: boolean;
}
