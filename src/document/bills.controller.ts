import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { DocumentService } from './bills.service';
import { CreateDocumentDto } from './dto/create-document.dto';

@ApiTags('Documents')
@Controller('document')
export class DocumentController {
  constructor(private readonly documentService: DocumentService) {}

  @Post()
  @ApiOperation({ summary: 'Add a BL / BC / invoice to a client or supplier' })
  create(@Body() dto: CreateDocumentDto) {
    return this.documentService.create(dto);
  }

  @Get()
  @ApiOperation({
    summary:
      'List documents (without file data), filtered by client or provider',
  })
  @ApiQuery({ name: 'client', required: false })
  @ApiQuery({ name: 'provider', required: false })
  @ApiQuery({
    name: 'generated',
    required: false,
    description: 'true: only shop Factures/Devis',
  })
  findAll(
    @Query('client') client?: string,
    @Query('provider') provider?: string,
    @Query('generated') generated?: string,
  ) {
    return this.documentService.findAll({
      client,
      provider,
      generated: generated === 'true',
    });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one document including its file' })
  findOne(@Param('id') id: string) {
    return this.documentService.findOne(id);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a document' })
  remove(@Param('id') id: string) {
    return this.documentService.remove(id);
  }
}
