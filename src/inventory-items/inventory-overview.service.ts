import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Article } from '../article/entities/article.entity';
import { ArticleSpeciale, InventoryOption, ShopSupply } from './inventory-items.entities';

export const UNASSIGNED = '__unassigned__';

type OverviewItem =
  | {
      kind: 'article';
      id: string;
      reference: string;
      marque: string;
      stockQuantity: number;
      shopQuantity: number;
    }
  | { kind: 'speciale'; id: string; name: string; category: string; quantity: number }
  | {
      kind: 'supply';
      id: string;
      name: string;
      category: string;
      quantity: number;
      status: 'INVENTORY' | 'SHOP';
    };

// Read-only overview of every storage pool (main inventory vs shop) grouped by
// emplacement. Articles carry a single `emplacement`; speciales and supplies
// can sit in several emplacements, so they are listed in each of them.
// Items without a location land in the "Unassigned" group.
@Injectable()
export class InventoryOverviewService {
  constructor(
    @InjectModel(Article.name) private readonly articles: Model<Article>,
    @InjectModel(ArticleSpeciale.name) private readonly speciales: Model<ArticleSpeciale>,
    @InjectModel(ShopSupply.name) private readonly supplies: Model<ShopSupply>,
    @InjectModel(InventoryOption.name) private readonly options: Model<InventoryOption>,
  ) {}

  async overview() {
    const [articles, speciales, supplies, locations] = await Promise.all([
      this.articles.find().select('reference marque emplacement stockQuantity shopQuantity').lean().exec(),
      this.speciales.find().select('name category quantity emplacements').lean().exec(),
      this.supplies.find().select('name category quantity status emplacements').lean().exec(),
      this.options.find({ type: 'LOCATION' }).collation({ locale: 'fr', strength: 2 }).sort({ name: 1 }).lean().exec(),
    ]);

    // Case-insensitive grouping, keeping the managed option's spelling.
    const groups = new Map<string, { key: string; name: string; items: OverviewItem[] }>();
    const groupFor = (raw?: string) => {
      const name = String(raw ?? '').trim();
      const key = name ? name.toLowerCase() : UNASSIGNED;
      let g = groups.get(key);
      if (!g) {
        g = { key, name: name || 'Sans emplacement', items: [] };
        groups.set(key, g);
      }
      return g;
    };
    for (const loc of locations as any[]) groupFor(loc.name);

    for (const a of articles as any[]) {
      groupFor(a.emplacement).items.push({
        kind: 'article',
        id: String(a._id),
        reference: a.reference ?? '',
        marque: a.marque ?? '',
        stockQuantity: Number(a.stockQuantity ?? 0),
        shopQuantity: Number(a.shopQuantity ?? 0),
      });
    }
    const places = (list: unknown) => {
      const arr = Array.isArray(list) ? list.map((x) => String(x ?? '').trim()).filter(Boolean) : [];
      return arr.length ? arr : [''];
    };
    for (const s of speciales as any[]) {
      for (const place of places(s.emplacements)) {
        groupFor(place).items.push({
          kind: 'speciale',
          id: String(s._id),
          name: s.name ?? '',
          category: s.category ?? '',
          quantity: Number(s.quantity ?? 0),
        });
      }
    }
    for (const s of supplies as any[]) {
      for (const place of places(s.emplacements)) {
        groupFor(place).items.push({
          kind: 'supply',
          id: String(s._id),
          name: s.name ?? '',
          category: s.category ?? '',
          quantity: Number(s.quantity ?? 0),
          status: s.status === 'SHOP' ? 'SHOP' : 'INVENTORY',
        });
      }
    }

    const out = [...groups.values()].map((g) => {
      let inventoryQuantity = 0;
      let shopQuantity = 0;
      for (const it of g.items) {
        if (it.kind === 'article') {
          inventoryQuantity += it.stockQuantity;
          shopQuantity += it.shopQuantity;
        } else if (it.kind === 'supply' && it.status === 'SHOP') {
          shopQuantity += it.quantity;
        } else {
          inventoryQuantity += it.quantity;
        }
      }
      return {
        key: g.key,
        name: g.name,
        unassigned: g.key === UNASSIGNED,
        itemCount: g.items.length,
        inventoryQuantity,
        shopQuantity,
        items: g.items,
      };
    });
    // Named emplacements alphabetically, the "Unassigned" group last.
    out.sort((a, b) => (a.unassigned ? 1 : b.unassigned ? -1 : a.name.localeCompare(b.name, 'fr')));

    const totals = out.reduce(
      (t, g) => ({
        inventoryQuantity: t.inventoryQuantity + g.inventoryQuantity,
        shopQuantity: t.shopQuantity + g.shopQuantity,
      }),
      { inventoryQuantity: 0, shopQuantity: 0 },
    );
    return {
      totals: {
        ...totals,
        articles: articles.length,
        speciales: speciales.length,
        supplies: supplies.length,
        emplacements: out.filter((g) => !g.unassigned).length,
      },
      emplacements: out,
    };
  }
}
