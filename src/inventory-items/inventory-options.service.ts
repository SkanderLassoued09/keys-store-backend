import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model } from 'mongoose';
import { Article } from '../article/entities/article.entity';
import { ArticleSpeciale, InventoryOption, OPTION_TYPES, OptionType, ShopSupply } from './inventory-items.entities';

const CI = { locale: 'fr', strength: 2 }; // "vitrine" == "Vitrine"

@Injectable()
export class InventoryOptionsService {
  constructor(
    @InjectModel(InventoryOption.name) private readonly options: Model<InventoryOption>,
    @InjectModel(Article.name) private readonly articles: Model<Article>,
    @InjectModel(ArticleSpeciale.name) private readonly speciales: Model<ArticleSpeciale>,
    @InjectModel(ShopSupply.name) private readonly supplies: Model<ShopSupply>,
  ) {}

  private type(t: unknown): OptionType {
    if (!OPTION_TYPES.includes(t as OptionType)) throw new BadRequestException(`Type invalide (${OPTION_TYPES.join(', ')}).`);
    return t as OptionType;
  }
  private name(n: unknown): string {
    const v = typeof n === 'string' ? n.trim().replace(/\s+/g, ' ') : '';
    if (!v) throw new BadRequestException('Le nom est obligatoire.');
    return v;
  }
  private dup(e: any): never {
    if (e?.code === 11000) throw new ConflictException('Ce nom existe déjà.');
    throw e;
  }

  // Each option with how many items use it (shown in the manager, blocks delete).
  async findAll(typeRaw: unknown) {
    const type = this.type(typeRaw);
    const list = await this.options.find({ type }).collation(CI).sort({ name: 1 }).lean();
    return Promise.all(list.map(async (o) => ({ ...o, usage: await this.usage(type, o.name) })));
  }

  create(body: any) {
    return this.options.create({ type: this.type(body?.type), name: this.name(body?.name) }).catch((e) => this.dup(e));
  }

  async rename(id: string, nameRaw: unknown) {
    if (!isValidObjectId(id)) throw new BadRequestException('Identifiant invalide.');
    const name = this.name(nameRaw);
    const old = await this.options.findById(id);
    if (!old) throw new NotFoundException('Introuvable.');
    if (old.name === name) return old;
    const updated = await this.options.findByIdAndUpdate(id, { name }, { new: true }).catch((e) => this.dup(e));
    // ponytail: no transaction — a crash mid-way leaves some items on the old name; rename again to fix.
    await this.replaceOnItems(old.type, old.name, name).catch((e) => {
      if (e?.code === 11000) throw new ConflictException('Renommage impossible : deux fournitures auraient le même nom, catégorie et statut.');
      throw e;
    });
    return updated;
  }

  async remove(id: string) {
    if (!isValidObjectId(id)) throw new BadRequestException('Identifiant invalide.');
    const opt = await this.options.findById(id);
    if (!opt) throw new NotFoundException('Introuvable.');
    const used = await this.usage(opt.type, opt.name);
    if (used) throw new ConflictException(`Utilisé par ${used} élément(s) : réaffectez-les avant de supprimer.`);
    await opt.deleteOne();
    return { deleted: true };
  }

  private async usage(type: OptionType, name: string): Promise<number> {
    if (type === 'SPECIALE_CATEGORY') return this.speciales.countDocuments({ category: name });
    if (type === 'SUPPLY_CATEGORY') return this.supplies.countDocuments({ category: name });
    const [a, u, s] = await Promise.all([
      this.articles.countDocuments({ emplacement: name }),
      this.speciales.countDocuments({ emplacements: name }),
      this.supplies.countDocuments({ emplacements: name }),
    ]);
    return a + u + s;
  }

  private async replaceOnItems(type: OptionType, from: string, to: string) {
    if (type === 'SPECIALE_CATEGORY') return this.speciales.updateMany({ category: from }, { $set: { category: to } });
    if (type === 'SUPPLY_CATEGORY') return this.supplies.updateMany({ category: from }, { $set: { category: to } });
    const set = { $set: { 'emplacements.$[e]': to } };
    const opts = { arrayFilters: [{ e: from }] };
    await this.articles.updateMany({ emplacement: from }, { $set: { emplacement: to } });
    await this.speciales.updateMany({ emplacements: from }, set, opts);
    await this.supplies.updateMany({ emplacements: from }, set, opts);
  }
}
