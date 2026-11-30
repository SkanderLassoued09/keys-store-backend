import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Provider } from 'src/provider/entities/provider.entity';
import { CreateArticleDto } from './dto/create-article.dto';
import { UpdateArticleDto } from './dto/update-article.dto';
import { Article } from './entities/article.entity';

const escapeRegex = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

@Injectable()
export class ArticleService implements OnModuleInit {
  private readonly logger = new Logger(ArticleService.name);

  constructor(
    @InjectModel(Article.name) private readonly articleModel: Model<Article>,
    @InjectModel(Provider.name) private readonly providerModel: Model<Provider>,
  ) {}

  // Manual fournisseur resolution that tolerates legacy rows where the
  // field holds a raw string (e.g. a name) instead of an ObjectId. Mongoose
  // populate() casts every collected value to ObjectId in one batched query
  // and crashes the entire request if any single value is invalid — this
  // method protects every read path from that.
  private async resolveFournisseurMap(
    rawValues: unknown[],
  ): Promise<Map<string, string>> {
    const validIds: Types.ObjectId[] = [];
    for (const v of rawValues) {
      if (!v) continue;
      const s = String(v);
      if (Types.ObjectId.isValid(s)) {
        validIds.push(new Types.ObjectId(s));
      }
    }
    if (validIds.length === 0) return new Map();
    const providers = await this.providerModel
      .find({ _id: { $in: validIds } })
      .select('name')
      .lean()
      .exec();
    return new Map(providers.map((p: any) => [String(p._id), p.name]));
  }

  private resolveFournisseur(
    raw: unknown,
    nameById: Map<string, string>,
  ): string | null {
    if (!raw) return null;
    const s = String(raw);
    if (!Types.ObjectId.isValid(s)) return null;
    return nameById.get(s) ?? null;
  }

  // One-time data upgrade: `name` was replaced by `reference`. Articles that
  // only had a name get it as their reference (the old name is left in place).
  async onModuleInit() {
    try {
      const res = await this.articleModel.collection.updateMany(
        {
          $or: [{ reference: { $exists: false } }, { reference: null }, { reference: '' }],
          name: { $type: 'string', $ne: '' },
        },
        [{ $set: { reference: { $trim: { input: '$name' } } } }],
      );
      if (res.modifiedCount) {
        this.logger.log(`Migrated ${res.modifiedCount} article(s): name -> reference`);
      }
    } catch (e) {
      this.logger.error(`name -> reference migration failed: ${e}`);
    }
  }

  // Whitelist + coerce one article payload. `partial` for updates.
  private clean(dto: any, partial = false): any {
    const out: any = { ...(dto ?? {}) };
    delete out._id;
    delete out.id;
    delete out.name;
    if (!partial || out.reference !== undefined) {
      out.reference = String(out.reference ?? '').trim().replace(/\s+/g, ' ');
      if (!out.reference) throw new BadRequestException('La référence est obligatoire.');
    }
    for (const k of ['purchasePrice', 'sellingPrice']) {
      if (!partial || out[k] !== undefined) {
        const n = Number(out[k]);
        if (out[k] === null || out[k] === '' || !Number.isFinite(n) || n < 0) {
          throw new BadRequestException(
            `${k === 'purchasePrice' ? "Prix d'achat" : 'Prix de vente'} invalide pour « ${out.reference ?? ''} ».`,
          );
        }
        out[k] = n;
      }
    }
    for (const k of ['stockQuantity', 'shopQuantity']) {
      if (out[k] === null || out[k] === '') out[k] = 0;
      if (out[k] !== undefined) {
        const n = Number(out[k]);
        if (!Number.isInteger(n) || n < 0) throw new BadRequestException('Quantité invalide.');
        out[k] = n;
      }
    }
    delete out.family; // replaced by `marque`
    if (out.marque !== undefined) out.marque = String(out.marque ?? '').trim().replace(/\s+/g, ' ');
    for (const k of ['category', 'subCategory']) if (out[k] === '') out[k] = null;
    if (out.emplacement !== undefined) out.emplacement = String(out.emplacement ?? '').trim();
    return out;
  }

  // A reference is unique inside its sub-category (or its category when it has
  // none): "4913" may exist under Trodat Printy and Trodat Imprint.
  private scopeOf(it: { subCategory?: any; category?: any }) {
    // Ids are stored as strings by this schema (older rows may hold ObjectIds): match both.
    const id = (v: any) => {
      const str = v ? String(v?._id ?? v) : '';
      return Types.ObjectId.isValid(str) ? str : null;
    };
    const anyForm = (str: string) => ({ $in: [str, new Types.ObjectId(str)] });
    const none = { $in: [null, ''] };
    const sub = id(it.subCategory);
    const cat = id(it.category);
    if (sub) return { key: `s:${sub}`, filter: { subCategory: anyForm(sub) } };
    if (cat) return { key: `c:${cat}`, filter: { category: anyForm(cat), subCategory: none } };
    return { key: '-', filter: { category: none, subCategory: none } };
  }

  private async assertFreeReferences(items: { reference: string; subCategory?: any; category?: any }[], exceptId?: string) {
    const seen = new Set<string>();
    for (const it of items) {
      const key = `${this.scopeOf(it).key}|${it.reference.toLowerCase()}`;
      if (seen.has(key)) throw new ConflictException(`Référence en double dans la série : « ${it.reference} ».`);
      seen.add(key);
    }
    const or = items.map((it) => ({
      reference: { $regex: `^${escapeRegex(it.reference)}$`, $options: 'i' },
      ...this.scopeOf(it).filter,
    }));
    const filter: any = { $or: or };
    if (exceptId) filter._id = { $ne: new Types.ObjectId(exceptId) };
    const taken = await this.articleModel.find(filter).select('reference').limit(20).lean().exec();
    if (taken.length) {
      const list = taken.map((t: any) => t.reference).join(', ');
      throw new ConflictException(`Référence(s) déjà utilisée(s) dans cette sous-catégorie : ${list}.`);
    }
  }

  async create(createArticleDto: CreateArticleDto): Promise<Article> {
    const data = this.clean(createArticleDto);
    await this.assertFreeReferences([data]);
    return await new this.articleModel(data).save();
  }

  // Batch from a reference range (UL1 … UL10): the client sends one entry per
  // reference, each with its own prices; emplacement / category / sub-category are
  // shared by the whole batch.
  async createMany(articles: CreateArticleDto[]): Promise<Article[]> {
    if (!Array.isArray(articles) || articles.length === 0) {
      throw new BadRequestException('Aucun article à créer.');
    }
    if (articles.length > 200) {
      throw new BadRequestException('200 articles maximum par création.');
    }
    const docs = articles.map((a) => this.clean(a));
    await this.assertFreeReferences(docs);
    // insertMany validates every doc first; ordered → stops on the first bad one.
    return (await this.articleModel.insertMany(docs, {
      ordered: true,
    })) as any;
  }

  async setSubCategoryPrices(body: {
    subCategory: string;
    purchasePrice: number;
    sellingPrice: number;
  }): Promise<{ matched: number; modified: number }> {
    const subCategory = String(body?.subCategory ?? '').trim();
    const purchasePrice = Number(body?.purchasePrice);
    const sellingPrice = Number(body?.sellingPrice);
    if (!Types.ObjectId.isValid(subCategory)) throw new BadRequestException('Sous-catégorie requise.');
    if (!(purchasePrice >= 0) || !(sellingPrice >= 0)) {
      throw new BadRequestException('Prix invalides.');
    }
    const res = await this.articleModel
      .updateMany(
        { subCategory: { $in: [subCategory, new Types.ObjectId(subCategory)] } },
        { $set: { purchasePrice, sellingPrice } },
      )
      .exec();
    return { matched: res.matchedCount, modified: res.modifiedCount };
  }

  async findAll(): Promise<any[]> {
    const articles = await this.articleModel.find().lean().exec();
    const nameById = await this.resolveFournisseurMap(
      articles.map((a) => a.fournisseur),
    );
    return articles.map((article) => ({
      ...article,
      fournisseur: this.resolveFournisseur(article.fournisseur, nameById),
    }));
  }

  async findOne(id: string): Promise<any> {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException(`Article with id ${id} not found`);
    }
    const article = await this.articleModel.findById(id).lean().exec();
    if (!article) {
      throw new NotFoundException(`Article with id ${id} not found`);
    }
    const nameById = await this.resolveFournisseurMap([article.fournisseur]);
    return {
      ...article,
      fournisseur: this.resolveFournisseur(article.fournisseur, nameById),
    };
  }

  async update(id: string, updateArticleDto: UpdateArticleDto): Promise<any> {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException(`Article with id ${id} not found`);
    }
    const data = this.clean(updateArticleDto, true);
    if (data.reference !== undefined || data.category !== undefined || data.subCategory !== undefined) {
      const current: any = await this.articleModel.findById(id).select('reference category subCategory').lean().exec();
      if (!current) throw new NotFoundException(`Article with id ${id} not found`);
      await this.assertFreeReferences(
        [
          {
            reference: data.reference ?? current.reference,
            category: data.category !== undefined ? data.category : current.category,
            subCategory: data.subCategory !== undefined ? data.subCategory : current.subCategory,
          },
        ],
        id,
      );
    }
    const updatedArticle = await this.articleModel
      .findByIdAndUpdate(id, data, { new: true })
      .lean()
      .exec();
    if (!updatedArticle) {
      throw new NotFoundException(`Article with id ${id} not found`);
    }
    const nameById = await this.resolveFournisseurMap([
      updatedArticle.fournisseur,
    ]);
    return {
      ...updatedArticle,
      fournisseur: this.resolveFournisseur(
        updatedArticle.fournisseur,
        nameById,
      ),
    };
  }

  async remove(id: string): Promise<{ message: string }> {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException(`Article with id ${id} not found`);
    }
    const deleted = await this.articleModel.findByIdAndDelete(id).exec();
    if (!deleted) {
      throw new NotFoundException(`Article with id ${id} not found`);
    }
    return { message: 'Article deleted successfully' };
  }

  async getArticleType(id: string) {
    try {
      return await this.articleModel.distinct('type');
    } catch (error) {
      console.log(error);
    }
  }

  async getArticlesByType(type: string) {
    try {
      return await this.articleModel.find({ type });
    } catch (error) {
      console.log(error);
    }
  }
}
