import { and, asc, count, desc, eq, gt, gte, ilike, isNull, lt, or, type AnyColumn, type SQLWrapper } from "drizzle-orm";
import { db, products, stockReceipts, suppliers } from "@/db";
import { errors, handler, isUuid, likePattern, ok, paginated, parseBody, parsePagination, parseSort } from "@/lib/api";
import { auditLog } from "@/lib/audit";
import { requireAuth } from "@/lib/auth";
import { ACTION_TYPES } from "@/lib/constants";
import { formatNumber, nextSequence, NUMBER_FORMATS, withNumberRetry } from "@/lib/number-generator";
import { canManageCosts } from "@/lib/line-costs";
import { requireAnyModule, requirePermission } from "@/lib/permissions";
import { reportToXlsx } from "@/lib/report-export";
import { getRequestMeta } from "@/lib/request-meta";
import {
  assertProductsExist,
  assertSupplierExists,
  orderVisibility,
  receiptCostVisibility,
  STOCK_RECEIPT_READ_ROUTES,
  stockReceiptQuery,
  syncReceiptPrices,
} from "@/lib/stock-receipts";
import {
  emptyToNull,
  missingReceiptCosts,
  STOCK_RECEIPT_SORT_FIELDS,
  stockReceiptCreateSchema,
  type StockReceiptSortField,
} from "@/lib/validations";

// Stock receipts are SHARED (no company scope), like products, batches and suppliers.

const sortColumns: Record<StockReceiptSortField, AnyColumn | SQLWrapper> = {
  receivedAt: stockReceipts.receivedAt,
  receiptNumber: stockReceipts.receiptNumber,
  productName: products.brandName,
  supplierName: suppliers.name,
  quantityReceived: stockReceipts.quantityReceived,
  quantityRemaining: stockReceipts.quantityRemaining,
};

/** YYYY-MM-DD in the business time zone → the instant that day starts there. */
const dayStart = (ymd: string) => new Date(`${ymd}T00:00:00+05:30`);
const DAY_MS = 24 * 60 * 60 * 1000;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

/**
 * GET /api/stock-receipts?search=&productId=&supplierId=&dateFrom=&dateTo=&unbatched=1&costMissing=1&format=xlsx
 * Paginated list (default newest first). `format=xlsx` exports every matching row. Cost fields and the
 * `costMissing` filter only with `manage_cost_prices`.
 */
export const GET = handler(async (req) => {
  const user = await requireAuth(req);
  await requireAnyModule(user, STOCK_RECEIPT_READ_ROUTES, { meta: getRequestMeta(req), companyId: null });

  const params = req.nextUrl.searchParams;
  const { page, pageSize, offset } = parsePagination(params);
  const sorted = parseSort(params, STOCK_RECEIPT_SORT_FIELDS, "receivedAt");
  const sortBy = sorted.sortBy;
  // Newest delivery first unless the user picked a sort.
  const isDesc = params.get("sortBy") ? sorted.desc : true;
  const search = params.get("search")?.trim();
  const id = (key: string) => {
    const v = params.get(key);
    if (v && !isUuid(v)) throw errors.badRequest(`Invalid ${key}`);
    return v || null;
  };
  const productId = id("productId");
  const supplierId = id("supplierId");
  const dateFrom = params.get("dateFrom");
  const dateTo = params.get("dateTo");
  if ((dateFrom && !YMD.test(dateFrom)) || (dateTo && !YMD.test(dateTo))) throw errors.badRequest("Dates must be YYYY-MM-DD");
  const costs = await canManageCosts(user);

  const where = and(
    eq(stockReceipts.isDeleted, false),
    productId ? eq(stockReceipts.productId, productId) : undefined,
    supplierId ? eq(stockReceipts.supplierId, supplierId) : undefined,
    dateFrom ? gte(stockReceipts.receivedAt, dayStart(dateFrom)) : undefined,
    dateTo ? lt(stockReceipts.receivedAt, new Date(dayStart(dateTo).getTime() + DAY_MS)) : undefined,
    params.get("unbatched") === "1" ? gt(stockReceipts.quantityRemaining, 0) : undefined,
    costs && params.get("costMissing") === "1" ? isNull(stockReceipts.costPriceLkr) : undefined,
    search
      ? or(
          ilike(stockReceipts.receiptNumber, likePattern(search)),
          ilike(products.brandName, likePattern(search)),
          ilike(products.productNumber, likePattern(search)),
          ilike(suppliers.name, likePattern(search)),
          ilike(stockReceipts.notes, likePattern(search)),
        )
      : undefined,
  );
  const order = [(isDesc ? desc : asc)(sortColumns[sortBy]), desc(stockReceipts.receiptNumber)];
  const orderVisible = await orderVisibility(user);
  const costVisible = receiptCostVisibility(costs);
  const visible = (row: Parameters<typeof orderVisible>[0]) => costVisible(orderVisible(row));

  if (params.get("format") === "xlsx") {
    const rows = (await stockReceiptQuery().where(where).orderBy(...order).limit(20_000)).map(orderVisible);
    const bytes = await reportToXlsx({
      title: "Stock receiving",
      subtitle: [dateFrom && `From ${dateFrom}`, dateTo && `to ${dateTo}`].filter(Boolean).join(" ") || "All deliveries",
      generatedAt: new Date().toISOString(),
      summary: [
        { label: "Deliveries", value: rows.length, kind: "number" },
        { label: "Units received", value: rows.reduce((t, r) => t + r.quantityReceived, 0), kind: "number" },
        { label: "Unbatched left", value: rows.reduce((t, r) => t + r.quantityRemaining, 0), kind: "number" },
      ],
      columns: [
        { key: "receivedAt", header: "Received on", kind: "date" },
        { key: "time", header: "Time", kind: "text" },
        { key: "receiptNumber", header: "GRN no.", kind: "text" },
        { key: "product", header: "Product", kind: "text" },
        { key: "supplier", header: "Supplier", kind: "text" },
        { key: "order", header: "For order", kind: "text" },
        { key: "quantityReceived", header: "Received qty", kind: "number" },
        { key: "unit", header: "Unit", kind: "text" },
        ...(costs
          ? [
              { key: "costPriceLkr", header: "Cost / unit (LKR)", kind: "lkr" as const },
              { key: "costPriceType", header: "Price type", kind: "text" as const },
            ]
          : []),
        { key: "quantityRemaining", header: "Unbatched left", kind: "number" },
        { key: "receivedBy", header: "Received by", kind: "text" },
        { key: "notes", header: "Note", kind: "text" },
      ],
      rows: rows.map((r) => ({
        receivedAt: r.receivedAt.toISOString(),
        time: r.receivedAt.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Colombo" }),
        receiptNumber: r.receiptNumber,
        product: `${r.productName} (${r.productNumber})`,
        supplier: r.supplierName,
        order: r.orderNumber,
        quantityReceived: r.quantityReceived,
        unit: r.productUnit,
        ...(costs ? { costPriceLkr: r.costPriceLkr, costPriceType: r.costPriceType } : {}),
        quantityRemaining: r.quantityRemaining,
        receivedBy: r.createdByName,
        notes: r.notes,
      })),
    });
    return new Response(Buffer.from(bytes), {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename="stock-receipts-${new Date().toISOString().slice(0, 10)}.xlsx"`,
        "cache-control": "private, no-store",
      },
    });
  }

  const [rows, [{ total }]] = await Promise.all([
    stockReceiptQuery().where(where).orderBy(...order).limit(pageSize).offset(offset),
    db
      .select({ total: count() })
      .from(stockReceipts)
      .innerJoin(products, eq(products.id, stockReceipts.productId))
      .innerJoin(suppliers, eq(suppliers.id, stockReceipts.supplierId))
      .where(where),
  ]);
  return paginated(rows.map(visible), total, page, pageSize);
});

/**
 * Receive stock: one GRN per product row, same supplier / date / note. Not linked to any order. Stock goes up at once.
 * Cost per unit + type: required from users with `manage_cost_prices` (each costed receipt gets its supplier price
 * history row), ignored from users without it (the receipt shows "Cost missing").
 */
export const POST = handler(async (req) => {
  const user = await requireAuth(req);
  const meta = getRequestMeta(req);
  await requirePermission(user, "receive_stock", { meta, companyId: null });

  const input = await parseBody(req, stockReceiptCreateSchema);
  const notes = emptyToNull(input.notes);
  const receivedAt = new Date(input.receivedAt);
  const costs = await canManageCosts(user);
  if (costs) {
    const [missing] = missingReceiptCosts(input.rows);
    if (missing) throw errors.badRequest(`Row ${missing.index + 1}: ${missing.message}`);
  }
  const rows = input.rows.map((r) => ({
    ...r,
    costPriceLkr: costs && r.costPriceLkr !== null ? r.costPriceLkr.toFixed(2) : null,
    costPriceType: costs && r.costPriceType ? r.costPriceType : null,
  }));

  await Promise.all([assertSupplierExists(input.supplierId), assertProductsExist(rows.map((r) => r.productId))]);

  const created = await withNumberRetry("stock_receipts_receipt_number_uq", () =>
    db.transaction(async (tx) => {
      const seq = await nextSequence(tx, stockReceipts, stockReceipts.receiptNumber);
      const inserted = await tx
        .insert(stockReceipts)
        .values(
          rows.map((r, i) => ({
            receiptNumber: formatNumber(NUMBER_FORMATS.stockReceipt, seq + i),
            productId: r.productId,
            supplierId: input.supplierId,
            quantityReceived: r.quantity,
            quantityRemaining: r.quantity,
            costPriceLkr: r.costPriceLkr,
            costPriceType: r.costPriceType,
            receivedAt,
            notes,
            createdBy: user.id,
          })),
        )
        .returning({
          id: stockReceipts.id,
          receiptNumber: stockReceipts.receiptNumber,
          productId: stockReceipts.productId,
          quantityReceived: stockReceipts.quantityReceived,
          costPriceLkr: stockReceipts.costPriceLkr,
          costPriceType: stockReceipts.costPriceType,
        });
      await syncReceiptPrices(tx, inserted.filter((r) => r.costPriceLkr !== null).map((r) => r.id));
      return inserted;
    }),
  );

  for (const r of created) {
    auditLog({
      user,
      companyId: null,
      actionType: ACTION_TYPES.STOCK_RECEIVED,
      entityName: "StockReceipt",
      entityId: r.id,
      newValue: { ...r, supplierId: input.supplierId, receivedAt: receivedAt.toISOString(), notes },
      meta,
    });
  }
  return ok(
    {
      receipts: created.map((r) => ({
        id: r.id,
        receiptNumber: r.receiptNumber,
        productId: r.productId,
        quantityReceived: r.quantityReceived,
        costMissing: r.costPriceLkr === null,
      })),
    },
    { status: 201 },
  );
});
