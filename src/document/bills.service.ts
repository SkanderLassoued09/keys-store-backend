import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types } from 'mongoose';
import { CreateDocumentDto } from './dto/create-document.dto';
import { Bills, DOCUMENT_TYPES } from './entities/bills.entity';

// ~10MB file → ~13.4MB base64; keeps the doc under Mongo's 16MB limit.
const MAX_FILE_DATA_LENGTH = 14 * 1024 * 1024;

@Injectable()
export class DocumentService {
  constructor(@InjectModel(Bills.name) private billsModel: Model<Bills>) {}

  async create(dto: CreateDocumentDto): Promise<Bills> {
    if (!DOCUMENT_TYPES.includes(dto?.type as any)) {
      throw new BadRequestException(
        'Type de document invalide (BL, BC, FACTURE ou DEVIS).',
      );
    }
    if (dto.content && typeof dto.content === 'object') {
      return this.createGenerated(dto);
    }
    if (dto.type === 'DEVIS') {
      throw new BadRequestException(
        'Un devis doit être généré depuis la caisse.',
      );
    }
    const hasClient = !!dto.client;
    const hasProvider = !!dto.provider;
    if (hasClient === hasProvider) {
      throw new BadRequestException(
        'Le document doit être lié à un client OU à un fournisseur.',
      );
    }
    const owner = hasClient ? dto.client : dto.provider;
    if (!isValidObjectId(owner)) {
      throw new BadRequestException('Identifiant client/fournisseur invalide.');
    }
    if (dto.fileData && dto.fileData.length > MAX_FILE_DATA_LENGTH) {
      throw new BadRequestException('Fichier trop volumineux (10 Mo max).');
    }
    const amount = Number(dto.amount);
    const doc = await this.billsModel.create({
      type: dto.type,
      number: dto.number?.trim() || undefined,
      date: dto.date ? new Date(dto.date) : undefined,
      amount: Number.isFinite(amount) && amount >= 0 ? amount : undefined,
      notes: dto.notes?.trim() || undefined,
      client: hasClient ? dto.client : undefined,
      provider: hasProvider ? dto.provider : undefined,
      fileName: dto.fileData ? dto.fileName : undefined,
      fileData: dto.fileData || undefined,
    });
    const { fileData, ...rest } = doc.toObject();
    return { ...rest, hasFile: !!fileData } as any;
  }

  // Facture / Devis generated in the shop: the number is assigned here
  // (FAC-YYYY-0001 / DEV-YYYY-0001) so two tills never get the same one.
  private async createGenerated(dto: CreateDocumentDto): Promise<Bills> {
    if (dto.type !== 'FACTURE' && dto.type !== 'DEVIS') {
      throw new BadRequestException(
        'Seules les factures et devis sont générés.',
      );
    }
    if (dto.client && !isValidObjectId(dto.client)) {
      throw new BadRequestException('Identifiant client invalide.');
    }
    const lines = Array.isArray(dto.content?.lines) ? dto.content.lines : [];
    if (!lines.length) {
      throw new BadRequestException('Le document ne contient aucune ligne.');
    }
    const date = dto.date ? new Date(dto.date) : new Date();
    const prefix = `${dto.type === 'FACTURE' ? 'FAC' : 'DEV'}-${date.getFullYear()}-`;
    const last = await this.billsModel
      .findOne({ generated: true, number: { $regex: `^${prefix}\\d+$` } })
      .sort({ number: -1 })
      .select('number')
      .lean()
      .exec();
    const seq = last ? parseInt(last.number.slice(prefix.length), 10) + 1 : 1;
    const number = prefix + String(seq).padStart(4, '0');
    const amount = Number(dto.amount);
    const doc = await this.billsModel.create({
      type: dto.type,
      number,
      date,
      amount: Number.isFinite(amount) && amount >= 0 ? amount : undefined,
      notes: dto.notes?.trim() || undefined,
      client: dto.client || undefined,
      generated: true,
      clientName: dto.clientName?.trim() || undefined,
      clientMf: dto.clientMf?.trim() || undefined,
      content: { ...dto.content, number, date: date.toISOString() },
    });
    return doc.toObject() as unknown as Bills;
  }

  // List without file payloads (they can be MBs each); `hasFile` flags them.
  async findAll(filter: {
    client?: string;
    provider?: string;
    generated?: boolean;
  }) {
    // Refs are stored as strings in this DB (project-wide); match both forms.
    const match: Record<string, unknown> = {};
    if (filter.generated) match.generated = true;
    for (const key of ['client', 'provider'] as const) {
      const id = filter[key];
      if (id === undefined) continue;
      if (!isValidObjectId(id))
        throw new BadRequestException(`${key} invalide.`);
      match[key] = { $in: [id, new Types.ObjectId(id)] };
    }
    return this.billsModel
      .aggregate([
        { $match: match },
        { $sort: { date: -1, createdAt: -1 } },
        {
          $addFields: {
            hasFile: {
              $gt: [{ $strLenBytes: { $ifNull: ['$fileData', ''] } }, 0],
            },
          },
        },
        { $project: { fileData: 0 } },
      ])
      .exec();
  }

  // Full document including the file (used for download/preview).
  async findOne(id: string): Promise<Bills> {
    if (!isValidObjectId(id))
      throw new NotFoundException('Document introuvable.');
    const document = await this.billsModel.findById(id).exec();
    if (!document) throw new NotFoundException('Document introuvable.');
    return document;
  }

  async remove(id: string): Promise<{ message: string }> {
    if (!isValidObjectId(id))
      throw new NotFoundException('Document introuvable.');
    const deleted = await this.billsModel.findByIdAndDelete(id).exec();
    if (!deleted) throw new NotFoundException('Document introuvable.');
    return { message: 'Document supprimé.' };
  }
}
