import type {
  OrderDocumentType,
  PermissionKey,
  DocumentSection,
  QuotationStatus,
  Role,
  OrderStatus,
  PriceType,
  SectionEnforcement,
  SupplierPriceSource,
} from "@/lib/constants";

/**
 * Internal cost per unit (LKR) on invoice lines — the batch's delivery cost at finalize. Present only in responses to
 * users with `manage_cost_prices` (the server removes the keys otherwise). Never printed.
 */
export interface LineCostFields {
  costPriceLkr?: number | null;
  costPriceType?: PriceType | null;
}

export type { DocumentSection, OrderDocumentType, OrderStatus, QuotationStatus, SectionEnforcement };

export interface SessionUser {
  id: string;
  username: string;
  role: Role;
  fullName: string;
}

export interface CompanySummary {
  id: string;
  name: string;
  isDefault: boolean;
}

export interface SessionInfo {
  user: SessionUser;
  profile: { email: string | null; phone: string | null; lastLoginAt: string | null };
  companies: CompanySummary[];
  permissions: PermissionKey[];
  routes: string[];
}

export interface ManagedUser {
  id: string;
  username: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  role: Role;
  status: "active" | "inactive";
  lastLoginAt: string | null;
  createdAt: string;
  companies: CompanySummary[];
}

export interface CompanyDetail {
  id: string;
  name: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  taxId: string | null;
  currency: string;
  hasLogo: boolean;
  logoPreviewUrl: string | null;
  createdAt: string;
  userCount: number;
  customerCount: number;
  orderCount: number;
}

export interface AuditLogEntry {
  id: string;
  createdAt: string;
  username: string | null;
  companyName: string | null;
  actionType: string;
  entityName: string | null;
  entityId: string | null;
  oldValue: string | null;
  newValue: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  page: string | null;
}

export interface PermissionMatrix {
  modules: { id: string; title: string; route: string; isDefault: boolean; ownerOnly: boolean }[];
  roles: { role: Exclude<Role, "owner">; permissions: PermissionKey[]; routes: string[] }[];
}

export interface SupplierPriceSummary {
  productId: string;
  productNumber: string;
  brandName: string;
  genericName: string | null;
  unit: string | null;
  manufacturerName: string | null;
  supplierCount: number;
  bestWholesale: number | null;
  bestRetail: number | null;
  bestOther: number | null;
  lastRecordedAt: string;
}

export interface SupplierPriceComparison {
  supplierId: string;
  supplierName: string;
  /** NULL for delivery costs (shared across companies). */
  companyName: string | null;
  priceType: string | null;
  priceLkr: number;
  previousPriceLkr: number | null;
  recordedAt: string;
  records: number;
  isBest: boolean;
}

export interface SupplierPriceRecord {
  id: string;
  priceLkr: number | null;
  priceType: string | null;
  recordedAt: string;
  notes: string | null;
  source: SupplierPriceSource | null;
  orderId: string | null;
  orderNumber: string | null;
  /** The delivery the price came from (source stock_receipt). */
  receiptId: string | null;
  receiptNumber: string | null;
  supplierName: string;
  supplierDeleted: boolean;
  companyName: string | null;
}

export interface Product {
  id: string;
  productNumber: string;
  brandName: string;
  genericName: string | null;
  manufacturerId: string | null;
  manufacturerName: string | null;
  unit: string | null;
  country: string | null;
  lowStockThreshold: number;
  /** unbatchedStock + batchStock (CLAUDE.md §7.9). */
  totalStock: number;
  /** Received, not yet turned into batches (stock receipts). */
  unbatchedStock: number;
  batchStock: number;
  batchCount: number;
  createdAt: string;
  updatedAt: string;
}

/** A delivery from the warehouse book (GRN). Shared — no company. Internal: never printed. */
export interface StockReceipt {
  id: string;
  receiptNumber: string;
  productId: string;
  productNumber: string;
  productName: string;
  productUnit: string | null;
  supplierId: string;
  supplierNumber: string;
  supplierName: string;
  /** "Received for" this PI; null when general stock or the order's company isn't accessible to the viewer. */
  orderId: string | null;
  orderNumber: string | null;
  orderCompanyId: string | null;
  quantityReceived: number;
  quantityRemaining: number;
  receivedAt: string;
  notes: string | null;
  /** Cost per unit (LKR) + type — present only for users with manage_cost_prices; null = "Cost missing". */
  costPriceLkr?: number | null;
  costPriceType?: PriceType | null;
  createdBy: string | null;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
}

/** One batch made or topped up from a receipt's stock (batch_intakes). */
export interface StockReceiptUse {
  batchId: string;
  batchNumber: string;
  mfd: string | null;
  exp: string | null;
  quantity: number;
  orderId: string | null;
  orderNumber: string | null;
  createdAt: string;
}

export interface StockReceiptDetail extends StockReceipt {
  usedFor: StockReceiptUse[];
}

/** Per product of a PI: ordered (all its lines) vs stock on hand (unbatched + batches). */
export interface OrderStockLine {
  productId: string;
  brandName: string;
  unit: string | null;
  ordered: number;
  inStock: number;
}

/** Per product of a PI: ordered (all its lines) vs received for this order. */
export interface OrderReceiptLine {
  productId: string;
  brandName: string;
  unit: string | null;
  ordered: number;
  received: number;
}

/** A confirmed PI stock can be received for ("For order" in the Receive-stock sheet). */
export interface ReceivableOrder {
  id: string;
  orderNumber: string;
  companyId: string;
  companyName: string;
  customerName: string;
  approvedAt: string | null;
  lines: OrderReceiptLine[];
}

/** Enough of a product to show it on a quotation line. */
export type ProductOption = Pick<Product, "id" | "productNumber" | "brandName" | "genericName" | "manufacturerName" | "unit">;

export interface ManufacturerOption {
  id: string;
  manufacturerNumber: string;
  name: string;
  country: string | null;
}

export interface Manufacturer extends ManufacturerOption {
  contactInfo: string | null;
  productCount: number;
  createdAt: string;
  updatedAt: string;
}

export type BatchStatus = "active" | "near_expiry" | "expired" | "inactive" | "out_of_stock";

export interface Batch {
  id: string;
  batchNumber: string;
  productId: string;
  productNumber: string;
  productName: string;
  productUnit: string | null;
  supplierId: string | null;
  supplierName: string | null;
  mfd: string | null;
  exp: string | null;
  stockQuantity: number;
  isActive: boolean;
  status: BatchStatus;
  createdAt: string;
  updatedAt: string;
}

export interface BatchDetail extends Batch {
  usage: { orders: number; invoices: number };
}

export interface SupplierOption {
  id: string;
  supplierNumber: string;
  name: string;
}

export interface Customer {
  id: string;
  companyId: string;
  companyName: string;
  customerNumber: string;
  code: string;
  name: string;
  businessName: string | null;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  country: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SimilarCustomer {
  id: string;
  customerNumber: string;
  name: string;
  businessName: string | null;
}

export interface CustomerSaveResult extends Customer {
  similar: SimilarCustomer[];
}

/** Shared across companies (no company fields). */
export interface Supplier {
  id: string;
  supplierNumber: string;
  name: string;
  contactPerson: string | null;
  phone: string | null;
  contactNumber: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  country: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BankAccount {
  id: string;
  companyId: string;
  companyName: string;
  bankName: string;
  accountNumber: string;
  swiftCode: string | null;
  branchName: string | null;
  otherDetails: string | null;
  createdAt: string;
}

export type InvoiceStatus = "draft" | "issued" | "cancelled";

export interface OrderListItem {
  id: string;
  companyId: string;
  companyName: string;
  orderNumber: string;
  documentType: OrderDocumentType;
  status: OrderStatus;
  customerId: string;
  customerName: string;
  customerCode: string;
  itemCount: number;
  itemsTotal: number;
  totalCnf: number;
  showFreight: boolean;
  showBankDetails: boolean;
  showOtherDetails: boolean;
  convertedFromQuotationId: string | null;
  revisionNumber: number;
  rejectionReason: string | null;
  /** Last time the PI was marked as sent. */
  sentAt: string | null;
  /** Invoiced and its CI issued — waiting for "Mark as paid & complete" (Phase 7d). */
  awaitingPayment: boolean;
  createdAt: string;
}

export interface BankSummary {
  id: string;
  bankName: string;
  accountNumber: string;
  swiftCode: string | null;
  branchName: string | null;
  otherDetails: string | null;
}

export interface OrderItemDetail {
  id: string;
  productId: string;
  productNumber: string;
  brandName: string;
  genericName: string | null;
  manufacturerName: string | null;
  country: string | null;
  mfd: string | null;
  exp: string | null;
  quantity: number;
  unit: string | null;
  sellingPriceUsd: number;
  totalUsd: number;
  batchId: string | null;
  batchNumber: string | null;
  batchMfd: string | null;
  batchExp: string | null;
  sortOrder: number;
}

export interface DocumentCustomer {
  id: string;
  customerNumber: string;
  code: string;
  name: string;
  businessName: string | null;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  country: string | null;
}

export interface OrderInvoiceRef {
  id: string;
  invoiceNumber: string;
  status: InvoiceStatus;
  createdAt: string;
}

/** The order's packing list (Phase 7: one per order, made on the Packing page). */
export interface OrderPackingListRef {
  id: string;
  shipmentReference: string | null;
  updatedAt: string;
  lineCount: number;
}

export interface OrderDetail {
  id: string;
  companyId: string;
  companyName: string;
  orderNumber: string;
  documentType: OrderDocumentType;
  status: OrderStatus;
  customer: DocumentCustomer;
  showFreight: boolean;
  showBankDetails: boolean;
  showOtherDetails: boolean;
  revisionNumber: number;
  convertedFromQuotationId: string | null;
  sourceQuotation: { id: string; quotationNumber: string } | null;
  airFreight: number;
  totalCnf: number;
  cnfDestination: string | null;
  shippingType: string | null;
  marks: string | null;
  paymentTerms: string | null;
  notes: string | null;
  showMfd: boolean;
  showExp: boolean;
  showGenericName: boolean;
  bankDetailId: string | null;
  bank: BankSummary | null;
  // Optional PI parties & signature (carried to CI at finalize)
  consigneeName: string | null;
  consigneeAddress: string | null;
  consigneeCountry: string | null;
  consigneePhone: string | null;
  consigneeEmail: string | null;
  notifyName: string | null;
  notifyAddress: string | null;
  notifyCountry: string | null;
  notifyPhone: string | null;
  notifyContactPerson: string | null;
  orderingName: string | null;
  orderingAddress: string | null;
  orderingCountry: string | null;
  orderingPhone: string | null;
  signatureId: string | null;
  /** The selected e-signature (label only; the image is loaded by the PDF routes). */
  signature: { id: string; label: string } | null;
  /** Phase 9a: company stamp printed centred in the footer (carried to the CI at finalize). */
  stampId: string | null;
  stamp: { id: string; label: string } | null;
  /** Phase 9a: advance payments (PI PDF only). */
  advancePayments: AdvancePayment[];
  advanceTotalUsd: number;
  /** The PI total as printed: total C&F with freight on, goods total with it off. */
  piTotalUsd: number;
  /** piTotalUsd − advances (≥ 0: advances can't exceed it, edits can't go below them). */
  balancePayableUsd: number;
  rejectionReason: string | null;
  rejectedAt: string | null;
  rejectedByName: string | null;
  approvedAt: string | null;
  approvedByName: string | null;
  sentAt: string | null;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
  items: OrderItemDetail[];
  invoices: OrderInvoiceRef[];
  activeInvoice: OrderInvoiceRef | null;
  packingList: OrderPackingListRef | null;
}

// ---------------------------------------------------------------- quotations (own table)

export interface QuotationListItem {
  id: string;
  quotationNumber: string;
  customerId: string;
  customerName: string;
  customerCode: string;
  companyId: string;
  companyName: string; // shown in the owner's cross-company view
  status: QuotationStatus;
  showFreight: boolean;
  showBankDetails: boolean;
  showOtherDetails: boolean;
  totalCnf: number;
  revisionNumber: number;
  rejectionReason: string | null;
  convertedToOrderId: string | null;
  /** Last time it was marked as sent. */
  sentAt: string | null;
  lineCount: number;
  itemsTotal: number;
  createdAt: string;
  createdByName: string | null;
}

/** A quotation line — never has a batch (quotations don't touch inventory). */
export interface QuotationItem {
  id: string;
  productId: string;
  productNumber: string;
  brandName: string;
  genericName: string | null;
  manufacturerName: string | null;
  country: string | null;
  mfd: string | null;
  exp: string | null;
  quantity: number;
  unit: string | null;
  sellingPriceUsd: number;
  totalUsd: number;
  sortOrder: number;
}

export interface QuotationDetail extends QuotationListItem {
  customer: DocumentCustomer;
  airFreight: number;
  cnfDestination: string | null;
  shippingType: string | null;
  marks: string | null;
  paymentTerms: string | null;
  notes: string | null;
  showMfd: boolean;
  showExp: boolean;
  showGenericName: boolean;
  bankDetailId: string | null;
  bank: BankSummary | null;
  rejectedAt: string | null;
  rejectedByName: string | null;
  convertedToOrder: {
    id: string;
    orderNumber: string;
    status: OrderStatus;
    activeInvoiceId: string | null;
    activeInvoiceStatus: InvoiceStatus | null;
  } | null;
  convertedAt: string | null;
  updatedAt: string;
  items: QuotationItem[];
}

/** Last price quoted to a customer for a product, from a quotation or a PI/order. */
export interface LastQuotedPrice {
  price: number;
  documentNumber: string;
  source: "quotation" | "order";
  date: string;
}

export interface RevisionSummary {
  id: string;
  revisionNumber: number;
  changeSummary: string | null;
  createdByName: string | null;
  createdAt: string;
}

export interface LowStockWarning {
  productId: string;
  brandName: string;
  threshold: number;
  totalStock: number;
}

/** Any batch of a product, so a batch number typed while packing can be matched (Phase 5). */
export interface KnownBatch {
  id: string;
  batchNumber: string;
  mfd: string | null;
  exp: string | null;
  stockQuantity: number;
  isActive: boolean;
  isDeleted: boolean;
  expired: boolean;
  supplierName: string | null;
}

/** One delivery of a product that still has unbatched stock (Phase 7b). */
export interface OpenDelivery {
  receiptId: string;
  receivedAt: string;
  supplierId: string;
  supplierName: string;
  remaining: number;
}

/** Unbatched (received) stock of a product per delivery, oldest first. */
export interface ReceivedStock {
  total: number;
  receipts: OpenDelivery[];
}

export interface ValidBatches {
  product: { id: string; brandName: string; lowStockThreshold: number; totalStock: number };
  batches: Batch[];
  knownBatches: KnownBatch[];
  received: ReceivedStock;
}

export interface InvoiceListItem {
  id: string;
  companyId: string;
  companyName: string;
  invoiceNumber: string;
  status: InvoiceStatus;
  orderId: string | null;
  orderNumber: string | null;
  customerId: string | null;
  customerName: string | null;
  consigneeName: string | null;
  totalAmountUsd: number;
  /** Issued and the order not completed yet (Phase 7d). */
  awaitingPayment: boolean;
  createdAt: string;
}

export interface InvoiceItemDetail extends LineCostFields {
  id: string;
  productId: string;
  productNumber: string;
  brandName: string;
  genericName: string | null;
  manufacturerName: string | null;
  country: string | null;
  batchId: string | null;
  batchNumber: string | null;
  mfd: string | null;
  exp: string | null;
  quantity: number;
  unit: string | null;
  sellingPriceUsd: number;
  lineTotal: number;
}

export interface Signature {
  id: string;
  label: string;
  url: string | null;
  createdAt: string;
}

/** Phase 9a: a company stamp (address seal) — same shape as a signature, owned by the company. */
export type CompanyStamp = Signature;

/** Phase 9a: money received in advance against a PI. */
export interface AdvancePayment {
  id: string;
  amountUsd: number;
  /** YYYY-MM-DD */
  receivedOn: string;
  reference: string | null;
  note: string | null;
  createdAt: string;
}

export interface InvoiceDetail {
  id: string;
  companyId: string;
  companyName: string;
  invoiceNumber: string;
  orderId: string | null;
  orderNumber: string | null;
  orderStatus: OrderStatus | null;
  orderDocumentType: OrderDocumentType | null;
  sourceQuotationId: string | null;
  packingListId: string | null;
  /** Sections the source PI had OFF that this CI must complete. */
  sectionEnforcement: SectionEnforcement | null;
  /** Enforced sections still incomplete — issuing is blocked until this is empty. */
  missingEnforcedSections: { section: DocumentSection; field: string; label: string }[];
  status: InvoiceStatus;
  /** From the source PI's print options. Batch no., MFD and EXP always print on the invoice. */
  showGenericName: boolean;
  airFreight: number;
  totalCnf: number;
  totalAmountUsd: number;
  amountInWords: string | null;
  cnfDestination: string | null;
  shippingType: string | null;
  marks: string | null;
  paymentTerms: string | null;
  notes: string | null;
  consigneeName: string | null;
  consigneeAddress: string | null;
  consigneeCountry: string | null;
  consigneePhone: string | null;
  consigneeEmail: string | null;
  notifyName: string | null;
  notifyAddress: string | null;
  notifyCountry: string | null;
  notifyPhone: string | null;
  notifyContactPerson: string | null;
  orderingName: string | null;
  orderingAddress: string | null;
  orderingCountry: string | null;
  orderingPhone: string | null;
  bankDetailId: string | null;
  signatureId: string | null;
  customer: { id: string; code: string; name: string; businessName: string | null } | null;
  bank: BankSummary | null;
  signature: { id: string; label: string; userId: string; url: string | null } | null;
  /** Phase 9a: company stamp printed centred in the footer. */
  stampId: string | null;
  stamp: { id: string; label: string } | null;
  items: InvoiceItemDetail[];
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A row of the Packing page list (Phase 7): one per order from `confirmed` on, with its packing list if any. */
export interface PackingOrderSummary {
  orderId: string;
  orderNumber: string;
  orderStatus: OrderStatus;
  companyName: string;
  customerName: string | null;
  packingListId: string | null;
  shipmentReference: string | null;
  totalCartons: string | null;
  date: string | null;
  lineCount: number | null;
  invoiceId: string | null;
  invoiceNumber: string | null;
  invoiceStatus: InvoiceStatus | null;
  /** Confirmed and some product is short of stock (Phase 8). */
  stockShort: boolean;
  updatedAt: string;
}

export interface PackingListItemDetail {
  id: string;
  /** Phase 9a: typed carton no. ("1 - 2"); null on a sub-line. */
  cartonNo: string | null;
  /** Phase 9a: packed in the same carton(s) as the line above. */
  sharesCarton: boolean;
  /** null = "Other item" (free text). */
  productId: string | null;
  description: string | null;
  packingDetails: string | null;
}

export interface PackingListDetail {
  id: string;
  orderId: string;
  orderNumber: string;
  orderStatus: OrderStatus;
  /** The live CI it prints for; null before the invoice exists (or after it was cancelled). */
  invoiceId: string | null;
  invoiceNumber: string | null;
  invoiceStatus: InvoiceStatus | null;
  companyId: string;
  shipmentReference: string | null;
  /** The invoice number once a live CI exists, else the PI number. */
  printedNumber: string;
  /** What the PDF prints: the typed reference, else `AIR SHIPMENT {printedNumber}`. */
  printedReference: string;
  totalCartons: string | null;
  containerInfo: string | null;
  grossWeightKg: number | null;
  netWeightKg: number | null;
  cbm: number | null;
  marks: string | null;
  date: string | null;
  /** Phase 9a: the list's own e-signature / company stamp (prefilled from the PI at creation). */
  signatureId: string | null;
  stampId: string | null;
  signature: { id: string; label: string } | null;
  stamp: { id: string; label: string } | null;
  createdAt: string;
  updatedAt: string;
  items: PackingListItemDetail[];
}
