// src/modules/service/service.service.ts
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Article } from 'src/article/entities/article.entity';
import { Settings } from 'src/settings/entities/settings.entity';
import { CreateWorkOrderDto } from './dto/create-work-order.dto';
import { UpdateWorkOrderDto } from './dto/update-work-order.dto';
import { WorkOrder } from './entities/work-order.entity';

@Injectable()
export class WorkOrderService {
  constructor(
    @InjectModel(WorkOrder.name)
    private readonly workOrderModel: Model<WorkOrder>,
    @InjectModel(Article.name)
    private readonly articleModel: Model<Article>,
    @InjectModel(Settings.name)
    private readonly settingsModel: Model<Settings>,
  ) {}

  async create(
    createWorkOrderDto: CreateWorkOrderDto,
  ): Promise<WorkOrder | any> {
    try {
      const createdWorkOrder = new this.workOrderModel(createWorkOrderDto);
      return createdWorkOrder.save();
    } catch (error) {
      console.log('error', error);
    }
  }

  async findAll(filters?: {
    from?: string;
    to?: string;
  }): Promise<WorkOrder[] | any> {
    try {
      const query: Record<string, any> = {};
      if (filters?.from || filters?.to) {
        query.createdAt = {};
        if (filters.from) {
          const from = new Date(filters.from);
          if (Number.isNaN(from.getTime())) {
            throw new BadRequestException('Date de dÃ©but invalide.');
          }
          query.createdAt.$gte = from;
        }
        if (filters.to) {
          const to = new Date(filters.to);
          if (Number.isNaN(to.getTime())) {
            throw new BadRequestException('Date de fin invalide.');
          }
          query.createdAt.$lte = to;
        }
      }

      return this.workOrderModel
        .find(query)
        .populate('employee client')
        .sort({ createdAt: -1 })
        .exec();
    } catch (error) {
      console.log('error', error);
      throw error;
    }
  }

  // Bulk insert with shop stock decrement.
  //
  // Standalone Mongo doesn't support multi-document transactions, so we use
  // the "compensating actions" pattern:
  //   1. For each article line, atomically decrement Article.shopQuantity
  //      with a $gte guard so concurrent confirmations can't oversell.
  //   2. If any decrement fails (insufficient shop stock), undo the prior
  //      decrements and throw 409.
  //   3. insertMany the WorkOrders. If that fails, undo all decrements.
  // Service entries (entryType === 'service') skip stock entirely.
  async createBulkOrderService(createBulkWorkOrderDto: any) {
    const entries: any[] = createBulkWorkOrderDto?.orderServices ?? [];
    if (!Array.isArray(entries) || entries.length === 0) {
      throw new BadRequestException('Aucune entrée à enregistrer.');
    }

    // Boundary validation: every line must have a positive integer quantity.
    for (const entry of entries) {
      const qty = Number(entry?.quantity);
      if (!Number.isFinite(qty) || qty <= 0) {
        throw new BadRequestException(
          `Quantité invalide pour "${entry?.name ?? 'entrée'}" (doit être > 0).`,
        );
      }
    }

    // Aggregate quantities per article._id so duplicate selections of the
    // same article in one submit hit the guard once with the correct total.
    const neededByArticle = new Map<string, number>();
    for (const entry of entries) {
      if (entry?.entryType === 'service') continue;
      if (!entry?.article) continue;
      if (!Types.ObjectId.isValid(entry.article)) {
        throw new BadRequestException(
          `Référence article invalide pour "${entry?.name ?? 'entrée'}".`,
        );
      }
      const id = String(entry.article);
      neededByArticle.set(
        id,
        (neededByArticle.get(id) ?? 0) + Number(entry.quantity),
      );
    }

    const decremented: Array<{ id: string; qty: number }> = [];
    // Unit purchase price per article (read from the decrement result) for
    // the bénéfice-based prime.
    const purchaseById = new Map<string, number>();
    // Commission rates are global (Settings): one for articles, one for
    // services. Read once per sale so every line gets the same rate.
    const settings = await this.settingsModel.findOne().lean().exec();
    const articlePercent = Math.max(
      0,
      Number(settings?.articleCommissionPercent ?? 0),
    );
    const servicePercent = Math.max(
      0,
      Number(settings?.serviceCommissionPercent ?? 0),
    );
    const rollback = async () => {
      for (const { id, qty } of decremented) {
        try {
          await this.articleModel
            .updateOne({ _id: id }, { $inc: { shopQuantity: qty } })
            .exec();
        } catch (rollbackErr) {
          // Last-resort log; don't mask the original error.
          console.error('Shop stock rollback failed for', id, rollbackErr);
        }
      }
    };

    try {
      for (const [id, qty] of neededByArticle.entries()) {
        const updated = await this.articleModel
          .findOneAndUpdate(
            { _id: id, shopQuantity: { $gte: qty } },
            { $inc: { shopQuantity: -qty } },
            { new: true },
          )
          .exec();

        if (!updated) {
          // Either the article doesn't exist or shop stock is insufficient.
          // Pull the doc once for a useful error message.
          const existing = await this.articleModel
            .findById(id)
            .select('reference shopQuantity')
            .exec();
          await rollback();
          if (!existing) {
            throw new NotFoundException(`Article introuvable (id: ${id}).`);
          }
          throw new ConflictException(
            `Stock magasin insuffisant pour: ${existing.reference} (disponible: ${existing.shopQuantity}, demandé: ${qty}).`,
          );
        }

        decremented.push({ id, qty });
        purchaseById.set(id, Number((updated as any).purchasePrice ?? 0) || 0);
      }

      // Snapshot the global rate onto each line (articles vs services);
      // client-sent percentages/primes are ignored and recomputed here.
      // The prime is paid on the BÉNÉFICE (profit), not the gross price:
      //   article: benefice = (unit selling − unit purchase) × qty,
      //            prime    = max(0, benefice × % / 100)
      //   service: benefice = unit price × qty (= `price`, the line total),
      //            prime    = benefice × % / 100
      // `price` is always the line total (unit × quantity) — that is what the
      // Shop sends and what every revenue report sums.
      const enriched = entries.map((e) => {
        const isService = e?.entryType === 'service';
        const percent = isService ? servicePercent : articlePercent;
        const quantity = Number(e?.quantity ?? 1) || 1;
        const linePrice = Number(e?.price ?? 0) || 0;
        let benefice: number;
        let purchasePrice = 0;
        if (isService) {
          benefice = linePrice;
        } else {
          purchasePrice = e?.article ? (purchaseById.get(String(e.article)) ?? 0) : 0;
          const unitSelling = linePrice / quantity;
          benefice = (unitSelling - purchasePrice) * quantity;
        }
        const rawPrime = (benefice * percent) / 100;
        const calculatedPrime = this.round(Math.max(0, rawPrime));
        return {
          ...e,
          commissionPercent: percent,
          purchasePrice: this.round(purchasePrice),
          benefice: this.round(benefice),
          calculatedPrime,
        };
      });

      const inserted = await this.workOrderModel.insertMany(enriched, {
        ordered: true,
      });
      return inserted;
    } catch (err) {
      // Compensate any successful decrements before propagating.
      // (If the error originated inside the loop, rollback already ran.)
      if (
        decremented.length &&
        !(err instanceof ConflictException) &&
        !(err instanceof NotFoundException)
      ) {
        await rollback();
      }
      throw err;
    }
  }

  async findOne(id: string): Promise<WorkOrder | any> {
    try {
      if (!Types.ObjectId.isValid(id)) {
        throw new NotFoundException(`WorkOrder with id ${id} not found`);
      }
      const workOrder = await this.workOrderModel
        .findById(id)
        .populate('employee client')
        .exec();
      if (!workOrder) {
        throw new NotFoundException(`WorkOrder with id ${id} not found`);
      }
      return workOrder;
    } catch (error) {
      console.log('error', error);
    }
  }

  async update(
    id: string,
    updateWorkOrderDto: UpdateWorkOrderDto,
  ): Promise<WorkOrder | any> {
    try {
      if (!Types.ObjectId.isValid(id)) {
        throw new NotFoundException(`WorkOrder with id ${id} not found`);
      }
      const updatedWorkOrder = await this.workOrderModel
        .findByIdAndUpdate(id, updateWorkOrderDto, { new: true })
        .populate('employee client')
        .exec();
      if (!updatedWorkOrder) {
        throw new NotFoundException(`WorkOrder with id ${id} not found`);
      }
      return updatedWorkOrder;
    } catch (error) {
      console.log('error', error);
    }
  }

  async remove(id: string): Promise<{ message: string } | any> {
    try {
      if (!Types.ObjectId.isValid(id)) {
        throw new NotFoundException(`WorkOrder with id ${id} not found`);
      }
      const deleted = await this.workOrderModel.findByIdAndDelete(id).exec();
      if (!deleted) {
        throw new NotFoundException(`WorkOrder with id ${id} not found`);
      }
      return { message: 'WorkOrder deleted successfully' };
    } catch (error) {
      console.log('error', error);
    }
  }

  private round(value: number): number {
    return Math.round(value * 1000) / 1000;
  }
}
