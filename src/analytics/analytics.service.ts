import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { WorkOrder } from '../work-order/entities/work-order.entity';
import { EmployeeLedger } from '../employee-ledger/entities/employee-ledger.entity';
import { WorkTask } from '../work-task/entities/work-task.entity';
import { Employee } from '../employee/entities/employee.entity';
import { Article } from '../article/entities/article.entity';
import { Category } from '../category/entities/category.entity';
import { Provider } from '../provider/entities/provider.entity';
import { ArticleReturn } from '../article-return/entities/article-return.entity';

const RETURN_TYPES = ['RETURN_REPLACED', 'RETURN_REFUNDED'];

@Injectable()
export class AnalyticsService {
  constructor(
    @InjectModel(WorkOrder.name)
    private readonly workOrderModel: Model<WorkOrder>,
    @InjectModel(EmployeeLedger.name)
    private readonly ledgerModel: Model<EmployeeLedger>,
    @InjectModel(WorkTask.name)
    private readonly workTaskModel: Model<WorkTask>,
    @InjectModel(Employee.name)
    private readonly employeeModel: Model<Employee>,
    @InjectModel(Article.name)
    private readonly articleModel: Model<Article>,
    @InjectModel(Category.name)
    private readonly categoryModel: Model<Category>,
    @InjectModel(Provider.name)
    private readonly providerModel: Model<Provider>,
    @InjectModel(ArticleReturn.name)
    private readonly returnModel: Model<ArticleReturn>,
  ) {}

  // Statistique Employé. Revenue and prime split by entryType; return rows
  // (negative) are left out of revenue but their prime (0/negative) is not
  // counted either. netRemaining = salary + primes − (advances + purchases).
  async employeeStats(from?: string, to?: string, employeeId?: string) {
    const start = from ? new Date(from) : (() => {
      const d = new Date();
      return new Date(d.getFullYear(), d.getMonth(), 1);
    })();
    const end = to ? new Date(to) : new Date();
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      throw new BadRequestException('Dates invalides.');
    }
    if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) end.setHours(23, 59, 59, 999);
    if (start > end) {
      throw new BadRequestException('La date de début doit précéder la date de fin.');
    }
    if (employeeId && !Types.ObjectId.isValid(employeeId)) {
      throw new BadRequestException('Employé invalide.');
    }
    const empFilter = employeeId ? new Types.ObjectId(employeeId) : null;

    const isReturn = { $in: ['$transactionType', RETURN_TYPES] };
    const isService = { $eq: ['$entryType', 'service'] };
    const sumIf = (cond: any, field: string) => ({
      $sum: { $cond: [cond, { $ifNull: [field, 0] }, 0] },
    });

    const [employees, woAgg, ledgerAgg] = await Promise.all([
      this.employeeModel
        .find(empFilter ? { _id: empFilter } : { isActive: { $ne: false } })
        .select('firstName lastName salary image')
        .lean()
        .exec(),
      this.workOrderModel
        .aggregate([
          {
            $match: {
              employee: empFilter ?? { $ne: null },
              createdAt: { $gte: start, $lte: end },
              refunded: { $ne: true },
            },
          },
          {
            $group: {
              _id: '$employee',
              articlesRevenue: sumIf({ $and: [{ $not: [isReturn] }, { $not: [isService] }] }, '$price'),
              articlesPrime: sumIf({ $and: [{ $not: [isReturn] }, { $not: [isService] }] }, '$calculatedPrime'),
              servicesRevenue: sumIf({ $and: [{ $not: [isReturn] }, isService] }, '$price'),
              servicesPrime: sumIf({ $and: [{ $not: [isReturn] }, isService] }, '$calculatedPrime'),
            },
          },
        ])
        .exec(),
      this.ledgerModel
        .aggregate([
          {
            $match: {
              ...(empFilter ? { employee: empFilter } : {}),
              date: { $gte: start, $lte: end },
            },
          },
          {
            $group: {
              _id: '$employee',
              avanceSalaire: sumIf({ $eq: ['$type', 'SALARY_ADVANCE'] }, '$amount'),
              achatMateriel: sumIf({ $eq: ['$type', 'MATERIAL_PURCHASE'] }, '$amount'),
            },
          },
        ])
        .exec(),
    ]);

    const r = (v: number) => Math.round((Number(v) || 0) * 1000) / 1000;
    const wo = new Map(woAgg.map((x: any) => [String(x._id), x]));
    const lg = new Map(ledgerAgg.map((x: any) => [String(x._id), x]));
    const rows = employees.map((e: any) => {
      const w: any = wo.get(String(e._id)) ?? {};
      const l: any = lg.get(String(e._id)) ?? {};
      const row = {
        employeeId: String(e._id),
        fullName: `${e.firstName ?? ''} ${e.lastName ?? ''}`.trim(),
        image: e.image || '',
        articlesRevenue: r(w.articlesRevenue),
        articlesPrime: r(w.articlesPrime),
        servicesRevenue: r(w.servicesRevenue),
        servicesPrime: r(w.servicesPrime),
        avanceSalaire: r(l.avanceSalaire),
        achatMateriel: r(l.achatMateriel),
        baseSalary: r(e.salary),
        netRemaining: 0,
      };
      row.netRemaining = r(
        row.baseSalary + row.articlesPrime + row.servicesPrime - row.avanceSalaire - row.achatMateriel,
      );
      return row;
    });
    rows.sort((a, b) => a.fullName.localeCompare(b.fullName));
    return { from: start, to: end, employees: rows };
  }

  // One pass per collection (4 aggregations total, NOT per-employee), merged
  // in-memory keyed by employee id — no N+1, all raw math done server-side.
  async employees(startDate?: string, endDate?: string) {
    const { start, end, days } = this.resolveRange(startDate, endDate);

    const isReturn = { $in: ['$transactionType', RETURN_TYPES] };

    const woAgg = await this.workOrderModel
      .aggregate([
        {
          $match: {
            employee: { $ne: null },
            createdAt: { $gte: start, $lte: end },
          },
        },
        {
          $group: {
            _id: '$employee',
            // Gross sales value handled (returns excluded — tracked separately).
            totalEarned: {
              $sum: { $cond: [isReturn, 0, { $ifNull: ['$price', 0] }] },
            },
            // Employee commission/prime earned on those lines.
            bonus: { $sum: { $ifNull: ['$calculatedPrime', 0] } },
            articlesSold: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $not: [isReturn] },
                      { $eq: [{ $ifNull: ['$entryType', 'article'] }, 'article'] },
                    ],
                  },
                  { $ifNull: ['$quantity', 0] },
                  0,
                ],
              },
            },
            servicesHandled: {
              $sum: { $cond: [{ $eq: ['$entryType', 'service'] }, 1, 0] },
            },
            workOrdersCount: { $sum: { $cond: [isReturn, 0, 1] } },
            returnsCount: { $sum: { $cond: [isReturn, 1, 0] } },
          },
        },
      ])
      .exec();

    const ledgerAgg = await this.ledgerModel
      .aggregate([
        { $match: { date: { $gte: start, $lte: end } } },
        {
          $group: {
            _id: '$employee',
            advancesTaken: {
              $sum: {
                $cond: [
                  { $eq: ['$type', 'SALARY_ADVANCE'] },
                  { $ifNull: ['$amount', 0] },
                  0,
                ],
              },
            },
            materialsBorrowedValue: {
              $sum: {
                $cond: [
                  { $in: ['$type', ['MATERIAL_BORROW', 'MATERIAL_PURCHASE']] },
                  { $ifNull: ['$amount', 0] },
                  0,
                ],
              },
            },
          },
        },
      ])
      .exec();

    const taskAgg = await this.workTaskModel
      .aggregate([
        {
          $match: {
            employee: { $ne: null },
            createdAt: { $gte: start, $lte: end },
          },
        },
        { $group: { _id: '$employee', tasksCount: { $sum: 1 } } },
      ])
      .exec();

    const employees = await this.employeeModel
      .find({ isActive: { $ne: false } })
      .select('firstName lastName')
      .lean()
      .exec();

    const woMap = new Map(woAgg.map((r: any) => [String(r._id), r]));
    const ledgerMap = new Map(ledgerAgg.map((r: any) => [String(r._id), r]));
    const taskMap = new Map(taskAgg.map((r: any) => [String(r._id), r]));

    return employees.map((emp: any) => {
      const id = String(emp._id);
      const wo: any = woMap.get(id) ?? {};
      const led: any = ledgerMap.get(id) ?? {};
      const tk: any = taskMap.get(id) ?? {};
      const workOrdersCount = wo.workOrdersCount ?? 0;
      const servicesHandled = wo.servicesHandled ?? 0;
      const productivityScore =
        days > 0
          ? Math.round(((workOrdersCount + servicesHandled) / days) * 100) / 100
          : 0;

      return {
        employeeId: id,
        fullName: `${emp.firstName ?? ''} ${emp.lastName ?? ''}`.trim(),
        totalEarned: this.round(wo.totalEarned ?? 0),
        bonus: this.round(wo.bonus ?? 0),
        articlesSold: wo.articlesSold ?? 0,
        servicesHandled,
        workOrdersCount,
        returnsCount: wo.returnsCount ?? 0,
        advancesTaken: this.round(led.advancesTaken ?? 0),
        materialsBorrowedValue: this.round(led.materialsBorrowedValue ?? 0),
        tasksCount: tk.tasksCount ?? 0,
        productivityScore,
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Business Intelligence dashboard — ONE endpoint. A single faceted pipeline
  // over WorkOrder (joined to Article for cost/category/supplier) produces every
  // section, plus a few tiny reuse passes (categories/providers/articles lists,
  // employee ledger + tasks). No per-row/per-entity queries → no N+1.
  //
  // Same conventions as the rest of the app:
  //   revenue       = Σ price               (RETURN_* rows carry NEGATIVE price)
  //   purchase cost = Σ purchasePrice × qty  (non-return article lines only)
  //   commission    = Σ calculatedPrime      (snapshotted at sale time; 0 on returns)
  // All money math is done here so the frontend only renders.
  // ---------------------------------------------------------------------------
  async business(startDate?: string, endDate?: string) {
    const { start, end, days } = this.resolveRange(startDate, endDate);
    // Adaptive time bucket: single day → hourly, up to ~2 months → daily, else monthly.
    const granularity: 'hour' | 'day' | 'month' =
      days <= 1 ? 'hour' : days <= 62 ? 'day' : 'month';
    const fmt =
      granularity === 'hour'
        ? '%Y-%m-%dT%H:00'
        : granularity === 'day'
          ? '%Y-%m-%d'
          : '%Y-%m';

    const isReturn = { $in: ['$transactionType', RETURN_TYPES] };
    const isSaleArticle = {
      $and: [{ $not: ['$_ret'] }, { $eq: ['$_entry', 'article'] }],
    };
    const saleArticleCost = {
      $cond: [isSaleArticle, { $multiply: ['$_purchase', '$_qty'] }, 0],
    };

    const [facet] = await this.workOrderModel
      .aggregate([
        { $match: { createdAt: { $gte: start, $lte: end } } },
        {
          $addFields: {
            _ret: isReturn,
            _entry: { $ifNull: ['$entryType', 'article'] },
            _price: { $ifNull: ['$price', 0] },
            _qty: { $ifNull: ['$quantity', 0] },
            _prime: { $ifNull: ['$calculatedPrime', 0] },
          },
        },
        // Join the parent article for purchase cost / real category / supplier.
        // `article` is stored as a string id; articles._id is an ObjectId, so
        // convert first or the join silently matches nothing (cost = 0).
        {
          $addFields: {
            _artId: {
              $convert: { input: '$article', to: 'objectId', onError: null, onNull: null },
            },
          },
        },
        {
          $lookup: {
            from: 'articles',
            localField: '_artId',
            foreignField: '_id',
            as: '_art',
          },
        },
        { $addFields: { _art: { $arrayElemAt: ['$_art', 0] } } },
        {
          $addFields: {
            _purchase: { $ifNull: ['$_art.purchasePrice', 0] },
            _catId: '$_art.category',
            _supId: '$_art.fournisseur',
            _artName: { $ifNull: ['$_art.reference', { $ifNull: ['$_art.name', '$name'] }] },
          },
        },
        {
          $facet: {
            kpis: [
              {
                $group: {
                  _id: null,
                  totalRevenue: { $sum: { $cond: ['$_ret', 0, '$_price'] } },
                  netRevenue: { $sum: '$_price' },
                  purchaseCost: { $sum: saleArticleCost },
                  articlesSold: {
                    $sum: { $cond: [isSaleArticle, '$_qty', 0] },
                  },
                  servicesCompleted: {
                    $sum: {
                      $cond: [
                        {
                          $and: [
                            { $not: ['$_ret'] },
                            { $eq: ['$_entry', 'service'] },
                          ],
                        },
                        1,
                        0,
                      ],
                    },
                  },
                  totalSales: { $sum: { $cond: ['$_ret', 0, 1] } },
                  totalReturns: { $sum: { $cond: ['$_ret', 1, 0] } },
                  totalCommissions: { $sum: '$_prime' },
                },
              },
            ],
            trend: [
              {
                $group: {
                  _id: { $dateToString: { format: fmt, date: '$createdAt' } },
                  revenue: { $sum: '$_price' },
                  cost: { $sum: saleArticleCost },
                  salesRevenue: { $sum: { $cond: ['$_ret', 0, '$_price'] } },
                  salesCount: { $sum: { $cond: ['$_ret', 0, 1] } },
                },
              },
              { $sort: { _id: 1 } },
            ],
            hourly: [
              {
                $group: {
                  _id: { $hour: '$createdAt' },
                  revenue: { $sum: '$_price' },
                },
              },
              { $sort: { _id: 1 } },
            ],
            salesMix: [
              {
                $group: {
                  _id: null,
                  articleRevenue: {
                    $sum: { $cond: [isSaleArticle, '$_price', 0] },
                  },
                  serviceRevenue: {
                    $sum: {
                      $cond: [
                        {
                          $and: [
                            { $not: ['$_ret'] },
                            { $eq: ['$_entry', 'service'] },
                          ],
                        },
                        '$_price',
                        0,
                      ],
                    },
                  },
                },
              },
            ],
            byEmployee: [
              { $match: { employee: { $ne: null } } },
              {
                $group: {
                  _id: '$employee',
                  articleRevenue: {
                    $sum: { $cond: [isSaleArticle, '$_price', 0] },
                  },
                  serviceRevenue: {
                    $sum: {
                      $cond: [
                        {
                          $and: [
                            { $not: ['$_ret'] },
                            { $eq: ['$_entry', 'service'] },
                          ],
                        },
                        '$_price',
                        0,
                      ],
                    },
                  },
                  totalRevenue: { $sum: { $cond: ['$_ret', 0, '$_price'] } },
                  articlesSold: { $sum: { $cond: [isSaleArticle, '$_qty', 0] } },
                  servicesCompleted: {
                    $sum: {
                      $cond: [
                        {
                          $and: [
                            { $not: ['$_ret'] },
                            { $eq: ['$_entry', 'service'] },
                          ],
                        },
                        1,
                        0,
                      ],
                    },
                  },
                  returnsProcessed: { $sum: { $cond: ['$_ret', 1, 0] } },
                  articleCommission: {
                    $sum: {
                      $cond: [{ $eq: ['$_entry', 'article'] }, '$_prime', 0],
                    },
                  },
                  serviceCommission: {
                    $sum: {
                      $cond: [{ $eq: ['$_entry', 'service'] }, '$_prime', 0],
                    },
                  },
                  totalCommission: { $sum: '$_prime' },
                  salesCount: { $sum: { $cond: ['$_ret', 0, 1] } },
                },
              },
            ],
            byCategory: [
              { $match: { _entry: 'article' } },
              {
                $group: {
                  _id: '$_catId',
                  revenue: { $sum: { $cond: ['$_ret', 0, '$_price'] } },
                  quantitySold: { $sum: { $cond: ['$_ret', 0, '$_qty'] } },
                  cost: { $sum: saleArticleCost },
                  returns: { $sum: { $cond: ['$_ret', 1, 0] } },
                },
              },
            ],
            byArticle: [
              { $match: { _entry: 'article', article: { $ne: null } } },
              {
                $group: {
                  _id: '$article',
                  name: { $first: '$_artName' },
                  quantitySold: { $sum: { $cond: ['$_ret', 0, '$_qty'] } },
                  revenue: { $sum: { $cond: ['$_ret', 0, '$_price'] } },
                  cost: { $sum: saleArticleCost },
                  returns: { $sum: { $cond: ['$_ret', 1, 0] } },
                },
              },
            ],
            bySupplier: [
              { $match: { _entry: 'article' } },
              {
                $group: {
                  _id: '$_supId',
                  revenue: { $sum: { $cond: ['$_ret', 0, '$_price'] } },
                  articlesSold: { $sum: { $cond: ['$_ret', 0, '$_qty'] } },
                  cost: { $sum: saleArticleCost },
                  returns: { $sum: { $cond: ['$_ret', 1, 0] } },
                },
              },
            ],
            returnsSummary: [
              { $match: { _ret: true } },
              {
                $group: {
                  _id: '$transactionType',
                  count: { $sum: 1 },
                  moneyLost: { $sum: '$_price' },
                },
              },
            ],
          },
        },
      ])
      .exec();

    // ---- Small reuse passes (lists + ledger + tasks) ------------------------
    const [cats, provs, articles, employees, ledgerAgg, taskAgg] =
      await Promise.all([
        this.categoryModel.find().select('name').lean().exec(),
        this.providerModel.find().select('name').lean().exec(),
        this.articleModel
          .find()
          .select('reference shopQuantity stockQuantity')
          .lean()
          .exec(),
        this.employeeModel
          .find({ isActive: { $ne: false } })
          .select('firstName lastName')
          .lean()
          .exec(),
        this.ledgerModel
          .aggregate([
            { $match: { date: { $gte: start, $lte: end } } },
            {
              $group: {
                _id: '$employee',
                advancesTaken: {
                  $sum: {
                    $cond: [
                      { $eq: ['$type', 'SALARY_ADVANCE'] },
                      { $ifNull: ['$amount', 0] },
                      0,
                    ],
                  },
                },
                materialsBorrowedValue: {
                  $sum: {
                    $cond: [
                      { $in: ['$type', ['MATERIAL_BORROW', 'MATERIAL_PURCHASE']] },
                      { $ifNull: ['$amount', 0] },
                      0,
                    ],
                  },
                },
              },
            },
          ])
          .exec(),
        this.workTaskModel
          .aggregate([
            {
              $match: {
                employee: { $ne: null },
                status: 'DONE',
                createdAt: { $gte: start, $lte: end },
              },
            },
            { $group: { _id: '$employee', tasksCount: { $sum: 1 } } },
          ])
          .exec(),
      ]);

    const catName = new Map(cats.map((c: any) => [String(c._id), c.name]));
    const provName = new Map(provs.map((p: any) => [String(p._id), p.name]));

    // ---- KPIs ---------------------------------------------------------------
    const k: any = facet?.kpis?.[0] ?? {};
    const totalRevenue = this.round(k.totalRevenue ?? 0);
    const netRevenue = this.round(k.netRevenue ?? 0);
    const purchaseCost = this.round(k.purchaseCost ?? 0);
    const grossProfit = this.round(netRevenue - purchaseCost);
    const totalSales = k.totalSales ?? 0;
    const totalReturns = k.totalReturns ?? 0;
    const kpis = {
      totalRevenue,
      netRevenue,
      grossProfit,
      purchaseCost,
      profitMargin: netRevenue ? this.round((grossProfit / netRevenue) * 100) : 0,
      averageTicket: totalSales ? this.round(totalRevenue / totalSales) : 0,
      totalSales,
      totalReturns,
      articlesSold: k.articlesSold ?? 0,
      servicesCompleted: k.servicesCompleted ?? 0,
      totalCommissions: this.round(k.totalCommissions ?? 0),
      returnRate: totalSales
        ? this.round((totalReturns / totalSales) * 100)
        : 0,
    };

    // ---- Trend + average-ticket evolution -----------------------------------
    const trend = (facet?.trend ?? []).map((b: any) => ({
      bucket: b._id,
      revenue: this.round(b.revenue ?? 0),
      profit: this.round((b.revenue ?? 0) - (b.cost ?? 0)),
      avgTicket: b.salesCount
        ? this.round((b.salesRevenue ?? 0) / b.salesCount)
        : 0,
    }));

    // ---- Busy hours (single-day filter only) --------------------------------
    const hourlyMap = new Map(
      (facet?.hourly ?? []).map((h: any) => [h._id, h.revenue]),
    );
    const hourly =
      granularity === 'hour'
        ? Array.from({ length: 24 }, (_, h) => ({
            hour: h,
            revenue: this.round((hourlyMap.get(h) as number) ?? 0),
          }))
        : [];

    // ---- Sales mix ----------------------------------------------------------
    const mix: any = facet?.salesMix?.[0] ?? {};
    const salesMix = {
      articleRevenue: this.round(mix.articleRevenue ?? 0),
      serviceRevenue: this.round(mix.serviceRevenue ?? 0),
    };

    // ---- Employees ----------------------------------------------------------
    const empMap = new Map(
      (facet?.byEmployee ?? []).map((r: any) => [String(r._id), r]),
    );
    const ledgerMap = new Map(ledgerAgg.map((r: any) => [String(r._id), r]));
    const taskMap = new Map(taskAgg.map((r: any) => [String(r._id), r]));
    const employeesOut = employees
      .map((emp: any) => {
        const id = String(emp._id);
        const e: any = empMap.get(id) ?? {};
        const l: any = ledgerMap.get(id) ?? {};
        const t: any = taskMap.get(id) ?? {};
        const salesCount = e.salesCount ?? 0;
        const totalRev = this.round(e.totalRevenue ?? 0);
        const servicesCompleted = e.servicesCompleted ?? 0;
        return {
          employeeId: id,
          fullName: `${emp.firstName ?? ''} ${emp.lastName ?? ''}`.trim(),
          articleRevenue: this.round(e.articleRevenue ?? 0),
          serviceRevenue: this.round(e.serviceRevenue ?? 0),
          totalRevenue: totalRev,
          articlesSold: e.articlesSold ?? 0,
          servicesCompleted,
          returnsProcessed: e.returnsProcessed ?? 0,
          articleCommission: this.round(e.articleCommission ?? 0),
          serviceCommission: this.round(e.serviceCommission ?? 0),
          totalCommission: this.round(e.totalCommission ?? 0),
          averageSale: salesCount ? this.round(totalRev / salesCount) : 0,
          productivityScore:
            days > 0
              ? Math.round(((salesCount + servicesCompleted) / days) * 100) / 100
              : 0,
          tasksCompleted: t.tasksCount ?? 0,
          salaryAdvances: this.round(l.advancesTaken ?? 0),
          materialsBorrowed: this.round(l.materialsBorrowedValue ?? 0),
        };
      })
      .sort((a, b) => b.totalRevenue - a.totalRevenue);

    // ---- Categories ---------------------------------------------------------
    const categories = (facet?.byCategory ?? [])
      .map((c: any) => {
        const revenue = this.round(c.revenue ?? 0);
        const qty = c.quantitySold ?? 0;
        return {
          categoryId: c._id ? String(c._id) : null,
          name: c._id
            ? (catName.get(String(c._id)) ?? 'Sans catégorie')
            : 'Sans catégorie',
          revenue,
          quantitySold: qty,
          avgSellingPrice: qty ? this.round(revenue / qty) : 0,
          grossProfit: this.round((c.revenue ?? 0) - (c.cost ?? 0)),
          returns: c.returns ?? 0,
        };
      })
      .sort((a, b) => b.revenue - a.revenue);

    // ---- Articles (best / worst) --------------------------------------------
    const artStats = (facet?.byArticle ?? []).map((a: any) => ({
      articleId: String(a._id),
      name: a.name ?? '—',
      quantitySold: a.quantitySold ?? 0,
      revenue: this.round(a.revenue ?? 0),
      profit: this.round((a.revenue ?? 0) - (a.cost ?? 0)),
      returns: a.returns ?? 0,
    }));
    const bestArticles = [...artStats]
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 10);
    const soldMap = new Map(artStats.map((a) => [a.articleId, a]));
    const worstArticles = articles
      .map((a: any) => {
        const s: any = soldMap.get(String(a._id));
        return {
          articleId: String(a._id),
          name: a.reference ?? '—',
          quantitySold: s?.quantitySold ?? 0,
          revenue: s?.revenue ?? 0,
          shopQuantity: a.shopQuantity ?? 0,
          stockQuantity: a.stockQuantity ?? 0,
        };
      })
      .sort(
        (a, b) => a.quantitySold - b.quantitySold || a.revenue - b.revenue,
      )
      .slice(0, 10);

    // ---- Suppliers ----------------------------------------------------------
    const suppliers = (facet?.bySupplier ?? [])
      .map((s: any) => ({
        supplierId: s._id ? String(s._id) : null,
        name: s._id
          ? (provName.get(String(s._id)) ?? 'Sans fournisseur')
          : 'Sans fournisseur',
        revenue: this.round(s.revenue ?? 0),
        articlesSold: s.articlesSold ?? 0,
        profit: this.round((s.revenue ?? 0) - (s.cost ?? 0)),
        returns: s.returns ?? 0,
      }))
      .sort((a, b) => b.revenue - a.revenue);

    // ---- Returns analysis ---------------------------------------------------
    let refundCount = 0;
    let replacementCount = 0;
    let moneyLost = 0;
    for (const r of facet?.returnsSummary ?? []) {
      if (r._id === 'RETURN_REFUNDED') refundCount = r.count;
      else if (r._id === 'RETURN_REPLACED') replacementCount = r.count;
      moneyLost += Math.abs(r.moneyLost ?? 0);
    }
    const returns = {
      refundCount,
      replacementCount,
      moneyLost: this.round(moneyLost),
      returnRate: kpis.returnRate,
      topArticles: [...artStats]
        .filter((a) => a.returns > 0)
        .sort((a, b) => b.returns - a.returns)
        .slice(0, 10)
        .map((a) => ({ name: a.name, count: a.returns })),
      topCategories: categories
        .filter((c) => c.returns > 0)
        .sort((a, b) => b.returns - a.returns)
        .slice(0, 10)
        .map((c) => ({ name: c.name, count: c.returns })),
    };

    // ---- Summary highlights -------------------------------------------------
    const highestRevenueBucket = [...trend].sort(
      (a, b) => b.revenue - a.revenue,
    )[0];
    const highestProfitBucket = [...trend].sort(
      (a, b) => b.profit - a.profit,
    )[0];
    const summary = {
      bestEmployee: employeesOut[0]
        ? { name: employeesOut[0].fullName, value: employeesOut[0].totalRevenue }
        : null,
      bestCategory: categories[0]
        ? { name: categories[0].name, value: categories[0].revenue }
        : null,
      bestArticle: bestArticles[0]
        ? { name: bestArticles[0].name, value: bestArticles[0].revenue }
        : null,
      highestRevenueDay: highestRevenueBucket
        ? {
            bucket: highestRevenueBucket.bucket,
            value: highestRevenueBucket.revenue,
          }
        : null,
      highestProfitDay: highestProfitBucket
        ? {
            bucket: highestProfitBucket.bucket,
            value: highestProfitBucket.profit,
          }
        : null,
      returnRate: kpis.returnRate,
    };

    return {
      range: {
        start: start.toISOString(),
        end: end.toISOString(),
        days,
        granularity,
      },
      kpis,
      trend,
      hourly,
      salesMix,
      employees: employeesOut,
      categories,
      bestArticles,
      worstArticles,
      suppliers,
      returns,
      summary,
    };
  }

  // ===========================================================================
  // "Statistique Hanout" — the simplified owner dashboard.
  //
  // Each widget is its own small builder taking the resolved period, so a new
  // widget is one more method + one more key in the returned object.
  //   revenue   = Σ price over the period (RETURN_* rows carry negative price)
  //   bénéfice  = revenue − purchase cost of the articles sold
  //               (purchase = snapshotted WorkOrder.purchasePrice, falling back
  //               to the article's current purchasePrice for older rows)
  // ===========================================================================
  static readonly LOW_STOCK_THRESHOLD = 5;

  async hanout(periodRaw?: string) {
    const period = this.resolvePeriod(periodRaw);
    const [summary, stock, returnsAndLowStock, trend, top] = await Promise.all([
      this.hanoutSummary(period),
      this.hanoutStockValuation(),
      this.hanoutReturnsAndLowStock(period),
      this.hanoutTrend(period),
      this.hanoutTopSold(period),
    ]);
    return {
      period: {
        key: period.key,
        start: period.start.toISOString(),
        end: period.end.toISOString(),
        granularity: period.granularity,
      },
      summary,
      stock,
      returnsAndLowStock,
      trend,
      topSold: top,
    };
  }

  private resolvePeriod(raw?: string) {
    const key: 'today' | 'week' | 'month' =
      raw === 'today' || raw === 'week' ? raw : 'month';
    const now = new Date();
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    if (key === 'week') {
      // Week starts on Monday.
      const dow = (start.getDay() + 6) % 7;
      start.setDate(start.getDate() - dow);
    } else if (key === 'month') {
      start.setDate(1);
    }
    const end = new Date(now);
    end.setHours(23, 59, 59, 999);
    const granularity: 'hour' | 'day' = key === 'today' ? 'hour' : 'day';
    return { key, start, end, granularity };
  }

  // WorkOrder rows of the period with the purchase price resolved per line.
  private linesWithCost(start: Date, end: Date): any[] {
    return [
      { $match: { createdAt: { $gte: start, $lte: end } } },
      {
        $addFields: {
          _ret: { $in: ['$transactionType', RETURN_TYPES] },
          _entry: { $ifNull: ['$entryType', 'article'] },
          _price: { $ifNull: ['$price', 0] },
          _qty: { $ifNull: ['$quantity', 0] },
          _artId: {
            $convert: { input: '$article', to: 'objectId', onError: null, onNull: null },
          },
        },
      },
      {
        $lookup: {
          from: 'articles',
          localField: '_artId',
          foreignField: '_id',
          as: '_art',
        },
      },
      { $addFields: { _art: { $arrayElemAt: ['$_art', 0] } } },
      {
        $addFields: {
          _unitPurchase: {
            $cond: [
              { $gt: [{ $ifNull: ['$purchasePrice', 0] }, 0] },
              '$purchasePrice',
              { $ifNull: ['$_art.purchasePrice', 0] },
            ],
          },
        },
      },
      {
        $addFields: {
          _cost: {
            $cond: [
              { $and: [{ $not: ['$_ret'] }, { $eq: ['$_entry', 'article'] }] },
              { $multiply: ['$_unitPurchase', '$_qty'] },
              0,
            ],
          },
        },
      },
    ];
  }

  private async hanoutSummary(p: { start: Date; end: Date }) {
    const [r] = await this.workOrderModel
      .aggregate([
        ...this.linesWithCost(p.start, p.end),
        {
          $group: {
            _id: null,
            revenue: { $sum: '$_price' },
            cost: { $sum: '$_cost' },
            sales: { $sum: { $cond: ['$_ret', 0, 1] } },
          },
        },
      ])
      .exec();
    const revenue = this.round(r?.revenue ?? 0);
    const benefice = this.round((r?.revenue ?? 0) - (r?.cost ?? 0));
    return { totalRevenue: revenue, totalBenefice: benefice, salesCount: r?.sales ?? 0 };
  }

  private async hanoutStockValuation() {
    const pos = (f: string) => ({ $max: [0, { $ifNull: [f, 0] }] });
    const [r] = await this.articleModel
      .aggregate([
        {
          $group: {
            _id: null,
            shopQuantity: { $sum: pos('$shopQuantity') },
            shopPurchaseValue: {
              $sum: { $multiply: [pos('$shopQuantity'), { $ifNull: ['$purchasePrice', 0] }] },
            },
            shopSellingValue: {
              $sum: { $multiply: [pos('$shopQuantity'), { $ifNull: ['$sellingPrice', 0] }] },
            },
            stockQuantity: { $sum: pos('$stockQuantity') },
            stockPurchaseValue: {
              $sum: { $multiply: [pos('$stockQuantity'), { $ifNull: ['$purchasePrice', 0] }] },
            },
            stockSellingValue: {
              $sum: { $multiply: [pos('$stockQuantity'), { $ifNull: ['$sellingPrice', 0] }] },
            },
          },
        },
      ])
      .exec();
    return {
      shop: {
        quantity: r?.shopQuantity ?? 0,
        purchaseValue: this.round(r?.shopPurchaseValue ?? 0),
        sellingValue: this.round(r?.shopSellingValue ?? 0),
      },
      inventory: {
        quantity: r?.stockQuantity ?? 0,
        purchaseValue: this.round(r?.stockPurchaseValue ?? 0),
        sellingValue: this.round(r?.stockSellingValue ?? 0),
      },
    };
  }

  private async hanoutReturnsAndLowStock(p: { start: Date; end: Date }) {
    const threshold = AnalyticsService.LOW_STOCK_THRESHOLD;
    const [returnsAgg, lowStockCount, lowStockItems] = await Promise.all([
      this.returnModel
        .aggregate([
          { $match: { returnDate: { $gte: p.start, $lte: p.end } } },
          {
            $group: {
              _id: null,
              count: { $sum: 1 },
              moneyLost: { $sum: { $abs: { $ifNull: ['$revenueImpact', 0] } } },
            },
          },
        ])
        .exec(),
      this.articleModel.countDocuments({ shopQuantity: { $lte: threshold } }).exec(),
      this.articleModel
        .find({ shopQuantity: { $lte: threshold } })
        .select('reference marque shopQuantity stockQuantity')
        .sort({ shopQuantity: 1, reference: 1 })
        .limit(5)
        .lean()
        .exec(),
    ]);
    return {
      returnsCount: returnsAgg[0]?.count ?? 0,
      returnsMoneyLost: this.round(returnsAgg[0]?.moneyLost ?? 0),
      lowStockThreshold: threshold,
      lowStockCount,
      lowStockItems: lowStockItems.map((a: any) => ({
        articleId: String(a._id),
        reference: a.reference ?? '',
        marque: a.marque ?? '',
        shopQuantity: a.shopQuantity ?? 0,
        stockQuantity: a.stockQuantity ?? 0,
      })),
    };
  }

  private async hanoutTrend(p: { start: Date; end: Date; granularity: 'hour' | 'day' }) {
    const fmt = p.granularity === 'hour' ? '%Y-%m-%dT%H:00' : '%Y-%m-%d';
    const rows = await this.workOrderModel
      .aggregate([
        ...this.linesWithCost(p.start, p.end),
        {
          $group: {
            _id: { $dateToString: { format: fmt, date: '$createdAt' } },
            revenue: { $sum: '$_price' },
            cost: { $sum: '$_cost' },
          },
        },
        { $sort: { _id: 1 } },
      ])
      .exec();
    return rows.map((b: any) => ({
      bucket: b._id,
      revenue: this.round(b.revenue ?? 0),
      benefice: this.round((b.revenue ?? 0) - (b.cost ?? 0)),
    }));
  }

  private async hanoutTopSold(p: { start: Date; end: Date }) {
    const rows = await this.workOrderModel
      .aggregate([
        ...this.linesWithCost(p.start, p.end),
        { $match: { _ret: false } },
        {
          $addFields: {
            _key: {
              $cond: [
                { $eq: ['$_entry', 'service'] },
                { $concat: ['s:', { $ifNull: ['$category', { $ifNull: ['$name', '—'] }] }] },
                { $concat: ['a:', { $toString: { $ifNull: ['$_artId', '$name'] } }] },
              ],
            },
          },
        },
        {
          $group: {
            _id: '$_key',
            entryType: { $first: '$_entry' },
            reference: { $first: { $ifNull: ['$_art.reference', '$name'] } },
            marque: { $first: { $ifNull: ['$_art.marque', ''] } },
            serviceName: { $first: { $ifNull: ['$category', '$name'] } },
            quantity: { $sum: '$_qty' },
            revenue: { $sum: '$_price' },
          },
        },
        { $sort: { quantity: -1, revenue: -1 } },
        { $limit: 5 },
      ])
      .exec();
    return rows.map((r: any) => ({
      entryType: r.entryType,
      name:
        r.entryType === 'service'
          ? (r.serviceName ?? '—')
          : [r.reference, r.marque].filter(Boolean).join(' — ') || '—',
      quantity: r.quantity ?? 0,
      revenue: this.round(r.revenue ?? 0),
    }));
  }

  // ===========================================================================
  // Employee primes — monthly net prime + quarterly payout cycle.
  //
  //   grossPrime      = Σ calculatedPrime of the employee's sale lines in the
  //                     month (bénéfice-based, snapshotted at sale time)
  //   totalRetourLoss = Σ |revenueImpact| of every ArticleReturn of the month
  //                     (refund amount, or purchase cost of the replacement)
  //   retourShare     = totalRetourLoss / number of active employees
  //   netMonthlyPrime = max(0, grossPrime − retourShare)
  //
  // Quarters: Q1 Jan–Mar, Q2 Apr–Jun, Q3 Jul–Sep, Q4 Oct–Dec.
  //   month 1 & 2: pay 50 % of net, hold 50 % in the quarterly reserve
  //   month 3    : pay 100 % of net + the two holdbacks
  // ===========================================================================
  async employeePrimes(yearRaw?: string, monthRaw?: string) {
    const now = new Date();
    const year = yearRaw ? Number(yearRaw) : now.getFullYear();
    const month = monthRaw ? Number(monthRaw) : now.getMonth() + 1;
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
      throw new BadRequestException('Mois invalide.');
    }
    const quarter = Math.ceil(month / 3);
    const firstMonth = (quarter - 1) * 3 + 1;
    const monthInQuarter = month - firstMonth + 1;

    const employees = await this.employeeModel
      .find({ isActive: { $ne: false } })
      .select('firstName lastName')
      .lean()
      .exec();
    const activeCount = employees.length;

    // One computation per month of the quarter up to the selected month.
    const months: Array<{
      month: number;
      totalRetourLoss: number;
      perEmployeeDeduction: number;
      gross: Map<string, number>;
    }> = [];
    for (let m = firstMonth; m <= month; m++) {
      const start = new Date(year, m - 1, 1, 0, 0, 0, 0);
      const end = new Date(year, m, 0, 23, 59, 59, 999);
      const [grossAgg, lossAgg] = await Promise.all([
        this.workOrderModel
          .aggregate([
            {
              $match: {
                employee: { $ne: null },
                createdAt: { $gte: start, $lte: end },
                transactionType: { $nin: RETURN_TYPES },
              },
            },
            { $group: { _id: '$employee', prime: { $sum: { $ifNull: ['$calculatedPrime', 0] } } } },
          ])
          .exec(),
        this.returnModel
          .aggregate([
            { $match: { returnDate: { $gte: start, $lte: end } } },
            {
              $group: {
                _id: null,
                loss: { $sum: { $abs: { $ifNull: ['$revenueImpact', 0] } } },
              },
            },
          ])
          .exec(),
      ]);
      const totalRetourLoss = this.round(lossAgg[0]?.loss ?? 0);
      months.push({
        month: m,
        totalRetourLoss,
        perEmployeeDeduction: activeCount ? this.round(totalRetourLoss / activeCount) : 0,
        gross: new Map(grossAgg.map((g: any) => [String(g._id), Number(g.prime) || 0])),
      });
    }

    const current = months[months.length - 1];
    const rows = employees.map((emp: any) => {
      const id = String(emp._id);
      const history = months.map((m, i) => {
        const grossPrime = this.round(m.gross.get(id) ?? 0);
        const netPrime = this.round(Math.max(0, grossPrime - m.perEmployeeDeduction));
        const isClose = i === 2; // month 3 of the quarter
        return {
          month: m.month,
          monthInQuarter: i + 1,
          grossPrime,
          retourShare: m.perEmployeeDeduction,
          netPrime,
          held: isClose ? 0 : this.round(netPrime * 0.5),
          paidOwnShare: isClose ? netPrime : this.round(netPrime * 0.5),
        };
      });
      const holdbacks = history.slice(0, 2).reduce((s, h) => s + h.held, 0);
      const cur = history[history.length - 1];
      const isClose = monthInQuarter === 3;
      // Paid at the end of the selected month.
      const paidThisMonth = this.round(isClose ? cur.netPrime + holdbacks : cur.paidOwnShare);
      // Holdbacks accumulated in the reserve so far this quarter (released
      // at the end of month 3).
      const quarterlyReserve = this.round(holdbacks);
      return {
        employeeId: id,
        fullName: `${emp.firstName ?? ''} ${emp.lastName ?? ''}`.trim(),
        grossPrime: cur.grossPrime,
        retourShare: cur.retourShare,
        netMonthlyPrime: cur.netPrime,
        paidThisMonth,
        heldThisMonth: cur.held,
        quarterlyReserve,
        // Month 3: actual payout. Months 1–2: what the reserve will add to the
        // month-3 payout (month-3's own net prime is not known yet).
        month3TotalPayout: isClose ? paidThisMonth : quarterlyReserve,
        history,
      };
    });

    return {
      year,
      month,
      quarter,
      monthInQuarter,
      isQuarterClose: monthInQuarter === 3,
      activeEmployeeCount: activeCount,
      totalRetourLoss: current.totalRetourLoss,
      perEmployeeDeduction: current.perEmployeeDeduction,
      employees: rows,
      totals: {
        grossPrime: this.round(rows.reduce((s, r) => s + r.grossPrime, 0)),
        netMonthlyPrime: this.round(rows.reduce((s, r) => s + r.netMonthlyPrime, 0)),
        paidThisMonth: this.round(rows.reduce((s, r) => s + r.paidThisMonth, 0)),
        quarterlyReserve: this.round(rows.reduce((s, r) => s + r.quarterlyReserve, 0)),
      },
    };
  }

  private resolveRange(startDate?: string, endDate?: string) {
    const now = new Date();
    const start = startDate
      ? new Date(startDate)
      : new Date(now.getFullYear(), now.getMonth(), 1);
    const end = endDate ? new Date(endDate) : new Date();
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      throw new BadRequestException('Plage de dates invalide.');
    }
    start.setHours(0, 0, 0, 0);
    end.setHours(23, 59, 59, 999);
    const days = Math.max(
      1,
      Math.ceil((end.getTime() - start.getTime()) / 86400000),
    );
    return { start, end, days };
  }

  private round(value: number): number {
    return Math.round(value * 1000) / 1000;
  }
}
