import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  Put,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam } from '@nestjs/swagger';
import { ArticleService } from './article.service';
import { CreateArticleDto } from './dto/create-article.dto';
import { UpdateArticleDto } from './dto/update-article.dto';
import { Article } from './entities/article.entity';

@ApiTags('Articles')
@Controller('article')
export class ArticleController {
  constructor(private readonly articleService: ArticleService) {}

  @Post()
  @ApiOperation({ summary: 'Create a new article' })
  @ApiResponse({ status: 201, description: 'Article created', type: Article })
  create(@Body() createArticleDto: CreateArticleDto) {
    return this.articleService.create(createArticleDto);
  }

  // Create many references at once (ul1 … ul10, or UL50, UL55, UL7).
  @Post('bulk')
  @ApiOperation({ summary: 'Create several articles in one request' })
  createMany(@Body() body: { articles: CreateArticleDto[] }) {
    return this.articleService.createMany(body?.articles);
  }

  // Same prices for a whole sub-category (e.g. every Maxell battery).
  @Patch('sub-category-prices')
  @ApiOperation({
    summary: 'Set purchase/selling price on every article of a sub-category',
  })
  setSubCategoryPrices(
    @Body()
    body: {
      subCategory: string;
      purchasePrice: number;
      sellingPrice: number;
    },
  ) {
    return this.articleService.setSubCategoryPrices(body);
  }

  @Get()
  @ApiOperation({ summary: 'Get all articles' })
  @ApiResponse({
    status: 200,
    description: 'List of articles',
    type: [Article],
  })
  findAll() {
    return this.articleService.findAll();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get article by ID' })
  @ApiParam({ name: 'id', type: String, description: 'Article ID' })
  @ApiResponse({ status: 200, description: 'Article found', type: Article })
  findOne(@Param('id') id: string) {
    return this.articleService.findOne(id);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update article by ID' })
  @ApiParam({ name: 'id', type: String, description: 'Article ID' })
  @ApiResponse({ status: 200, description: 'Article updated', type: Article })
  update(@Param('id') id: string, @Body() updateArticleDto: UpdateArticleDto) {
    return this.articleService.update(id, updateArticleDto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete article by ID' })
  @ApiParam({ name: 'id', type: String, description: 'Article ID' })
  @ApiResponse({ status: 200, description: 'Article deleted' })
  remove(@Param('id') id: string) {
    return this.articleService.remove(id);
  }
}
