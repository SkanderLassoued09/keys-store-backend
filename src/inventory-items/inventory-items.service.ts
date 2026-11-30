import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model } from 'mongoose';
import { ArticleSpeciale, ShopSupply, SUPPLY_STATUSES, SupplyStatus } from './inventory-items.entities';

const MAX_IMAGE_CHARS = 14 * 1024 * 1024; // ~10 MB file as base64

// No global ValidationPipe: whitelist and coerce fields here.
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const money = (v: unknown) => {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n) || n < 0) throw new BadRequestException('Prix invalide.');
  return Math.round(n * 1000) / 1000;
};
const count = (v: unknown, label = 'Quantité') => {
  const n = Number(v ?? 0);
  if (!Number.isInteger(n) || n < 0) throw new BadRequestException(`${label} invalide.`);
  return n;
};
const places = (v: unknown) =>
  [...new Set((Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []).map(text).filter(Boolean))];
const checkId = (id: string) => {
  if (!isValidObjectId(id)) throw new BadRequestException('Identifiant invalide.');
};

@Injectable()
export class InventoryItemsService {
  constructor(
    @InjectModel(ArticleSpeciale.name) private readonly speciales: Model<ArticleSpeciale>,
    @InjectModel(ShopSupply.name) private readonly supplies: Model<ShopSupply>,
  ) {}

  // ===== ArticleSpeciale =====
  private specialeFields(body: any, partial: boolean) {
    const out: Record<string, unknown> = {};
    if (!partial || body.name !== undefined) {
      out.name = text(body.name);
      if (!out.name) throw new BadRequestException('Le nom est obligatoire.');
    }
    if (!partial || body.category !== undefined) out.category = text(body.category);
    if (!partial || body.purchasePrice !== undefined) out.purchasePrice = money(body.purchasePrice);
    if (!partial || body.sellingPrice !== undefined) out.sellingPrice = money(body.sellingPrice);
    if (!partial || body.quantity !== undefined) out.quantity = count(body.quantity ?? 1);
    if (!partial || body.emplacements !== undefined) out.emplacements = places(body.emplacements);
    if (!partial || body.image !== undefined) {
      const img = typeof body.image === 'string' ? body.image : '';
      if (img && !img.startsWith('data:image/') && !/^https?:\/\//.test(img)) throw new BadRequestException('Image invalide.');
      if (img.length > MAX_IMAGE_CHARS) throw new BadRequestException('Image trop volumineuse (10 Mo max).');
      out.image = img;
    }
    return out;
  }

  createSpeciale(body: any) {
    return this.speciales.create(this.specialeFields(body, false));
  }
  findSpeciales() {
    return this.speciales.find().sort({ category: 1, name: 1 }).lean();
  }
  async updateSpeciale(id: string, body: any) {
    checkId(id);
    const doc = await this.speciales.findByIdAndUpdate(id, { $set: this.specialeFields(body, true) }, { new: true, runValidators: true });
    if (!doc) throw new NotFoundException('Article spécial introuvable.');
    return doc;
  }
  async removeSpeciale(id: string) {
    checkId(id);
    const doc = await this.speciales.findByIdAndDelete(id);
    if (!doc) throw new NotFoundException('Article spécial introuvable.');
    return { deleted: true };
  }

  // ===== ShopSupply =====
  private supplyFields(body: any, partial: boolean) {
    const out: Record<string, unknown> = {};
    if (!partial || body.name !== undefined) {
      out.name = text(body.name);
      if (!out.name) throw new BadRequestException('Le nom est obligatoire.');
    }
    if (!partial || body.category !== undefined) out.category = text(body.category);
    if (!partial || body.price !== undefined) out.price = money(body.price);
    if (!partial || body.emplacements !== undefined) out.emplacements = places(body.emplacements);
    if (!partial || body.quantity !== undefined) out.quantity = count(body.quantity);
    if (!partial || body.status !== undefined) {
      const s = body.status ?? 'INVENTORY';
      if (!SUPPLY_STATUSES.includes(s)) throw new BadRequestException('Statut invalide (INVENTORY ou SHOP).');
      out.status = s;
    }
    return out;
  }

  private duplicate(e: any): never {
    if (e?.code === 11000) throw new ConflictException('Cette fourniture existe déjà à cet endroit (même nom, catégorie et statut).');
    throw e;
  }

  createSupply(body: any) {
    return this.supplies.create(this.supplyFields(body, false)).catch((e) => this.duplicate(e));
  }
  findSupplies(status?: string) {
    const filter = status && SUPPLY_STATUSES.includes(status as SupplyStatus) ? { status } : {};
    return this.supplies.find(filter).sort({ category: 1, name: 1, status: 1 }).lean();
  }
  async updateSupply(id: string, body: any) {
    checkId(id);
    const doc = await this.supplies
      .findByIdAndUpdate(id, { $set: this.supplyFields(body, true) }, { new: true, runValidators: true })
      .catch((e) => this.duplicate(e));
    if (!doc) throw new NotFoundException('Fourniture introuvable.');
    return doc;
  }
  async removeSupply(id: string) {
    checkId(id);
    const doc = await this.supplies.findByIdAndDelete(id);
    if (!doc) throw new NotFoundException('Fourniture introuvable.');
    return { deleted: true };
  }

  // +/- stock on one row (used up, restocked). Atomic, never below zero.
  async adjustSupply(id: string, deltaRaw: unknown) {
    checkId(id);
    const delta = Number(deltaRaw);
    if (!Number.isInteger(delta) || delta === 0) throw new BadRequestException('Ajustement invalide.');
    const doc = await this.supplies.findOneAndUpdate(
      { _id: id, quantity: { $gte: Math.max(0, -delta) } },
      { $inc: { quantity: delta } },
      { new: true },
    );
    if (doc) return doc;
    if (!(await this.supplies.exists({ _id: id }))) throw new NotFoundException('Fourniture introuvable.');
    throw new BadRequestException('Quantité insuffisante.');
  }

  // Move N units from this row to the other location (INVENTORY <-> SHOP).
  // Same pattern as article stock: guarded decrement, then upsert the
  // counterpart, with a compensating rollback if the second write fails.
  async moveSupply(id: string, quantityRaw: unknown) {
    checkId(id);
    const qty = count(quantityRaw);
    if (qty < 1) throw new BadRequestException('Quantité à déplacer invalide.');
    const source = await this.supplies.findOneAndUpdate(
      { _id: id, quantity: { $gte: qty } },
      { $inc: { quantity: -qty } },
      { new: true },
    );
    if (!source) {
      if (!(await this.supplies.exists({ _id: id }))) throw new NotFoundException('Fourniture introuvable.');
      throw new BadRequestException('Quantité insuffisante pour ce déplacement.');
    }
    const to: SupplyStatus = source.status === 'SHOP' ? 'INVENTORY' : 'SHOP';
    try {
      const target = await this.supplies.findOneAndUpdate(
        { name: source.name, category: source.category, status: to },
        { $inc: { quantity: qty }, $setOnInsert: { price: source.price, emplacements: source.emplacements } },
        { new: true, upsert: true },
      );
      return { source, target };
    } catch (e) {
      await this.supplies.updateOne({ _id: id }, { $inc: { quantity: qty } });
      throw e;
    }
  }

  // ===== Worth =====
  // ArticleSpeciale: cost = prix d'achat × quantité (stock value), retail =
  // prix de vente × quantité (expected sales). ShopSupply: price × quantity.
  async worth() {
    const [u] = await this.speciales.aggregate([
      {
        $group: {
          _id: null,
          value: { $sum: { $multiply: [{ $ifNull: ['$purchasePrice', 0] }, { $ifNull: ['$quantity', 0] }] } },
          retail: { $sum: { $multiply: [{ $ifNull: ['$sellingPrice', 0] }, { $ifNull: ['$quantity', 0] }] } },
          quantity: { $sum: { $ifNull: ['$quantity', 0] } },
          count: { $sum: 1 },
        },
      },
    ]);
    const s = await this.supplies.aggregate([
      { $group: { _id: '$status', value: { $sum: { $multiply: ['$price', '$quantity'] } }, quantity: { $sum: '$quantity' } } },
    ]);
    const by = (st: SupplyStatus) => s.find((r) => r._id === st) ?? { value: 0, quantity: 0 };
    const r3 = (n: number) => Math.round(n * 1000) / 1000;
    const speciales = { value: r3(u?.value ?? 0), retail: r3(u?.retail ?? 0), quantity: u?.quantity ?? 0, count: u?.count ?? 0 };
    const inventory = { value: r3(by('INVENTORY').value), quantity: by('INVENTORY').quantity };
    const shop = { value: r3(by('SHOP').value), quantity: by('SHOP').quantity };
    return { speciales, supplies: { inventory, shop, value: r3(inventory.value + shop.value) }, total: r3(speciales.value + inventory.value + shop.value) };
  }
}
