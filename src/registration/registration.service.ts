import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types } from 'mongoose';
import {
  Associe,
  AssocieStamp,
  KeyRegistration,
  StampRegistration,
} from './entities/registration.entities';

// One compressed photo is ~100-300 KB; cap each image well below the 15 MB
// body limit and Mongo's 16 MB document limit.
const MAX_IMAGE_LENGTH = 4 * 1024 * 1024;
const MAX_STAMPS = 10;
const LIST_LIMIT = 200;

type Body = Record<string, unknown>;

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

function image(v: unknown, label: string): string {
  const s = str(v);
  if (!/^data:image\/[a-z+]+;base64,/i.test(s)) {
    throw new BadRequestException(`${label} manquante ou invalide.`);
  }
  if (s.length > MAX_IMAGE_LENGTH) {
    throw new BadRequestException(`${label} trop volumineuse.`);
  }
  return s;
}

function required(v: unknown, label: string): string {
  const s = str(v);
  if (!s) throw new BadRequestException(`${label} obligatoire.`);
  return s;
}

// CIN → exactly 4 digits; AUTRE → any non-empty reference.
function identity(dto: Body) {
  const idType = dto.idType;
  if (idType === 'CIN') {
    const cinLast4 = str(dto.cinLast4);
    if (!/^\d{4}$/.test(cinLast4)) {
      throw new BadRequestException(
        'Les 4 derniers chiffres du CIN sont obligatoires.',
      );
    }
    return { idType, cinLast4 } as const;
  }
  if (idType === 'AUTRE') {
    return {
      idType,
      otherDocId: required(dto.otherDocId, 'La référence du document est'),
    } as const;
  }
  throw new BadRequestException('Type de pièce invalide (CIN ou AUTRE).');
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

@Injectable()
export class RegistrationService {
  constructor(
    @InjectModel(KeyRegistration.name)
    private readonly keyModel: Model<KeyRegistration>,
    @InjectModel(StampRegistration.name)
    private readonly stampModel: Model<StampRegistration>,
    @InjectModel(Associe.name) private readonly associeModel: Model<Associe>,
    @InjectModel(AssocieStamp.name)
    private readonly associeStampModel: Model<AssocieStamp>,
  ) {}

  // ---------- Clés auto / moto ----------
  async createKey(dto: Body) {
    const id = identity(dto);
    const fullName = required(dto.fullName, 'Le nom complet est');
    let plate: Record<string, string>;
    if (dto.plateType === 'TUNISIE') {
      const plateLeft = str(dto.plateLeft);
      const plateRight = str(dto.plateRight);
      if (!/^\d{1,3}$/.test(plateLeft) || !/^\d{1,4}$/.test(plateRight)) {
        throw new BadRequestException(
          'Matricule tunisien invalide (3 chiffres + 4 chiffres).',
        );
      }
      plate = { plateType: 'TUNISIE', plateLeft, plateRight };
    } else if (dto.plateType === 'AUTRE') {
      plate = {
        plateType: 'AUTRE',
        plateOther: required(dto.plateOther, 'Le matricule est'),
      };
    } else {
      throw new BadRequestException('Type de matricule invalide.');
    }
    const signature = image(dto.signature, 'Signature');
    return this.keyModel.create({ ...id, fullName, ...plate, signature });
  }

  listKeys(q?: string) {
    const term = str(q);
    const filter = term
      ? {
          $or: [
            { fullName: { $regex: escapeRegex(term), $options: 'i' } },
            { cinLast4: { $regex: escapeRegex(term) } },
            { otherDocId: { $regex: escapeRegex(term), $options: 'i' } },
            { plateLeft: { $regex: escapeRegex(term) } },
            { plateRight: { $regex: escapeRegex(term) } },
            { plateOther: { $regex: escapeRegex(term), $options: 'i' } },
          ],
        }
      : {};
    return this.keyModel
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(LIST_LIMIT)
      .lean()
      .exec();
  }

  // ---------- Cachets (clients directs) ----------
  async createStamp(dto: Body) {
    const id = identity(dto);
    return this.stampModel.create({
      ...id,
      fullName: required(dto.fullName, 'Le nom complet est'),
      documentImage: image(dto.documentImage, 'Image du document'),
      stampImage: image(dto.stampImage, 'Image du cachet'),
      signature: image(dto.signature, 'Signature'),
    });
  }

  listStamps(q?: string) {
    const term = str(q);
    const filter = term
      ? {
          $or: [
            { fullName: { $regex: escapeRegex(term), $options: 'i' } },
            { cinLast4: { $regex: escapeRegex(term) } },
            { otherDocId: { $regex: escapeRegex(term), $options: 'i' } },
          ],
        }
      : {};
    return this.stampModel
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(LIST_LIMIT)
      .lean()
      .exec();
  }

  // ---------- Associés ----------
  createAssocie(dto: Body) {
    return this.associeModel.create({
      fullName: required(dto.fullName, 'Le nom complet est'),
      idImage: image(dto.idImage, "Photo de la pièce d'identité"),
      phone: required(dto.phone, 'Le téléphone est'),
      shopAddress: required(dto.shopAddress, "L'adresse du local est"),
      signature: image(dto.signature, 'Signature'),
    });
  }

  listAssocies() {
    return this.associeModel.find().sort({ fullName: 1 }).lean().exec();
  }

  private async associeOr404(id: string) {
    if (!isValidObjectId(id))
      throw new NotFoundException('Associé introuvable.');
    const a = await this.associeModel.exists({ _id: id });
    if (!a) throw new NotFoundException('Associé introuvable.');
  }

  async addAssocieStamps(id: string, dto: Body) {
    await this.associeOr404(id);
    const raw = Array.isArray(dto.stampImages) ? dto.stampImages : [];
    if (raw.length === 0) {
      throw new BadRequestException(
        'Au moins une image de cachet est requise.',
      );
    }
    if (raw.length > MAX_STAMPS) {
      throw new BadRequestException(
        `${MAX_STAMPS} cachets maximum par document.`,
      );
    }
    return this.associeStampModel.create({
      associeId: new Types.ObjectId(id),
      documentImage: image(dto.documentImage, 'Image du document'),
      stampImages: raw.map((s, i) => image(s, `Image du cachet ${i + 1}`)),
    });
  }

  async listAssocieStamps(id: string) {
    await this.associeOr404(id);
    return this.associeStampModel
      .find({ associeId: new Types.ObjectId(id) })
      .sort({ createdAt: -1 })
      .lean()
      .exec();
  }
}
