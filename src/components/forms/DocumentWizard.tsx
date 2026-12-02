"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Check, History, Loader2, Plus, Printer } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { Controller, useForm, useWatch, type FieldPath } from "react-hook-form";
import { toast } from "sonner";
import { CustomerFormSheet } from "@/components/forms/CustomerFormSheet";
import { FormField } from "@/components/forms/FormField";
import { QuotationItemsEditor } from "@/components/forms/QuotationItemsEditor";
import { EntityCombobox } from "@/components/shared/EntityCombobox";
import { PageHeader } from "@/components/shared/PageHeader";
import { SectionToggle } from "@/components/shared/SectionToggle";
import { SelectCompanyNotice } from "@/components/shared/SelectCompanyNotice";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { SignaturePicker } from "@/components/forms/SignaturePicker";
import { useCompany } from "@/hooks/use-company";
import { usePermissions } from "@/hooks/use-permissions";
import { showError } from "@/lib/alerts";
import { api, errorMessage } from "@/lib/api-client";
import { formatUsd, monYY } from "@/lib/format";
import { lineTotalCents, toCents } from "@/lib/money";
import { cn } from "@/lib/utils";
import { cnfTotalLabel, SHIPPING_MODE, TOTAL_LABELS } from "@/lib/constants";
import { createProformaSchema, type PartyFieldsInput } from "@/lib/validations/orders";
import { createQuotationSchema, type QuotationCreateInput } from "@/lib/validations/quotations";
import type { BankAccount, Customer, Product, ProductOption, Signature } from "@/types/entities";

/** Form values for a quotation or PI — both schemas have the same shape. */
export type DocumentFormValues = QuotationCreateInput;
export type DocumentMode = "quotation" | "proforma";

const MODES = {
  quotation: {
    label: "quotation",
    title: "Quotation",
    newTitle: "New quotation",
    listLabel: "Quotations",
    listHref: "/quotations",
    href: (id: string) => `/quotations/${id}`,
    apiBase: "/api/quotations",
    nextNumberPath: "/api/quotations/next-number",
    queryKey: "quotations",
    schema: createQuotationSchema,
    sectionsDefault: false,
    sectionsHint: "All optional — quotations leave these out unless you switch them on.",
  },
  proforma: {
    label: "proforma invoice",
    title: "Proforma invoice",
    newTitle: "New proforma invoice",
    listLabel: "Orders",
    listHref: "/orders",
    href: (id: string) => `/orders/${id}`,
    apiBase: "/api/orders",
    nextNumberPath: "/api/orders/next-number",
    queryKey: "orders",
    schema: createProformaSchema,
    sectionsDefault: true,
    sectionsHint:
      "Included by default on proforma invoices. Any section you switch off must be completed on the invoice.",
  },
} as const;

const STEPS = ["Customer", "Products", "Sections", "Preview"] as const;
const STEP = {
  customer: STEPS.indexOf("Customer"),
  products: STEPS.indexOf("Products"),
  sections: STEPS.indexOf("Sections"),
  preview: STEPS.indexOf("Preview"),
};

/** Print options at the top of the Products step — they also decide whether MFD/EXP are required. */
const PRINT_OPTIONS = [
  ["showGenericName", "Generic name"],
  ["showMfd", "MFD"],
  ["showExp", "EXP"],
] as const;

const FREIGHT_FIELDS = ["airFreight", "cnfDestination"] as const;
const BANK_FIELDS = ["bankDetailId"] as const;
const OTHER_FIELDS = ["paymentTerms", "marks", "notes"] as const;
const SECTIONS = [
  { toggle: "showFreight", fields: FREIGHT_FIELDS },
  { toggle: "showBankDetails", fields: BANK_FIELDS },
  { toggle: "showOtherDetails", fields: OTHER_FIELDS },
] as const;

/** Fields validated before leaving each step. */
const STEP_FIELDS: FieldPath<DocumentFormValues>[][] = [
  ["customerId"],
  ["showMfd", "showExp", "showGenericName", "items"],
  ["showFreight", "showBankDetails", "showOtherDetails", ...FREIGHT_FIELDS, ...BANK_FIELDS, ...OTHER_FIELDS],
  [],
];

/** An existing document being edited. */
export interface ExistingDocument {
  id: string;
  number: string;
  companyName: string;
  status: string;
  revisionNumber: number;
  values: DocumentFormValues & Partial<PartyFieldsInput>;
  products: ProductOption[];
}

/** Default empty values for party/signature fields (PI only). */
const BLANK_PARTIES: PartyFieldsInput = {
  consigneeName: "",
  consigneeAddress: "",
  consigneeCountry: "",
  consigneePhone: "",
  consigneeEmail: "",
  notifyName: "",
  notifyAddress: "",
  notifyCountry: "",
  notifyPhone: "",
  notifyContactPerson: "",
  orderingName: "",
  orderingAddress: "",
  orderingCountry: "",
  orderingPhone: "",
  signatureId: "",
};

function blankValues(sectionsOn: boolean): DocumentFormValues {
  return {
    customerId: "",
    items: [],
    airFreight: 0,
    cnfDestination: "",
    marks: "",
    paymentTerms: "",
    notes: "",
    bankDetailId: "",
    showMfd: true,
    showExp: true,
    showGenericName: true,
    showFreight: sectionsOn,
    showBankDetails: sectionsOn,
    showOtherDetails: sectionsOn,
    ...BLANK_PARTIES,
  };
}

/** What saving an edit does, by status (mirrors the API's revision rules). */
function editNote(existing: ExistingDocument): string {
  const next = existing.revisionNumber + 1;
  switch (existing.status) {
    case "sent":
    case "negotiating":
      return `Saving creates revision ${next} and marks it as negotiating.`;
    case "confirmed":
      return `Saving creates revision ${next}, voids the customer's confirmation and moves it back to negotiating — send it again for the customer to re-confirm.`;
    case "accepted":
      return `Saving creates revision ${next} and moves it back to negotiating — send it again for the customer to re-accept.`;
    case "rejected":
      return `Saving starts revision ${next} as a draft.`;
    default:
      return `Draft — changes update revision ${existing.revisionNumber}.`;
  }
}

/**
 * Create/edit wizard shared by quotations (`mode="quotation"`, sections OFF by default) and
 * proforma invoices (`mode="proforma"`, sections ON by default). No batches are chosen here.
 */
export function DocumentWizard({ mode, existing }: { mode: DocumentMode; existing?: ExistingDocument }) {
  const cfg = MODES[mode];
  const isEdit = !!existing;
  const router = useRouter();
  const queryClient = useQueryClient();
  const { companyId, isAllCompanies, currentCompany } = useCompany();
  const { can } = usePermissions();
  const canAddCustomer = !isEdit && can("manage_customers");
  const [customerSheetOpen, setCustomerSheetOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [furthest, setFurthest] = useState(isEdit ? STEPS.length - 1 : 0);

  const form = useForm<DocumentFormValues>({
    resolver: zodResolver(cfg.schema),
    defaultValues: existing?.values ?? blankValues(cfg.sectionsDefault),
    mode: "onTouched",
  });
  const { control, register, setValue, getValues, trigger, handleSubmit, formState } = form;
  const { errors } = formState;
  const values = useWatch({ control }) as DocumentFormValues;

  const enabled = !!companyId;
  const customers = useQuery({
    queryKey: ["customers", companyId, "options"],
    queryFn: () => api.list<Customer>("/api/customers", { pageSize: 200, sortBy: "name" }),
    enabled,
    staleTime: 60_000,
  });
  const banks = useQuery({
    queryKey: ["bank-details", companyId, "options"],
    queryFn: () => api.list<BankAccount>("/api/bank-details", { pageSize: 200 }),
    enabled,
    staleTime: 60_000,
  });
  // Same cache entry as SignaturePicker — used to name the chosen signature on the Preview step.
  const signatureList = useQuery({
    queryKey: ["signatures", companyId],
    queryFn: () => api.get<Signature[]>("/api/signatures"),
    enabled: enabled && mode === "proforma",
  });
  const products = useQuery({
    queryKey: ["products", "options"],
    queryFn: () => api.list<Product>("/api/products", { pageSize: 200, sortBy: "brandName" }),
    staleTime: 60_000,
  });
  // The number contains the customer code, so it can only be previewed once a customer is picked.
  const nextNumber = useQuery({
    queryKey: [cfg.queryKey, companyId, "next-number", values.customerId],
    queryFn: () =>
      api.get<{ quotationNumber?: string; orderNumber?: string }>(cfg.nextNumberPath, { customerId: values.customerId }),
    enabled: enabled && !isEdit && !!values.customerId,
  });
  const previewNumber = nextNumber.data?.quotationNumber ?? nextNumber.data?.orderNumber;

  const customerOptions = useMemo(
    () =>
      (customers.data?.data ?? []).map((c) => ({
        value: c.id,
        label: c.businessName || c.name,
        hint: `${c.code}${c.country ? ` · ${c.country}` : ""}`,
      })),
    [customers.data],
  );
  const selectedCustomer = customers.data?.data.find((c) => c.id === values.customerId);
  // Lines can reference products outside the cached list (edit mode, or picked via server search).
  const [remembered, setRemembered] = useState<ProductOption[]>(() => existing?.products ?? []);
  const productById = useMemo(() => {
    const map = new Map<string, ProductOption>(remembered.map((p) => [p.id, p]));
    for (const p of products.data?.data ?? []) map.set(p.id, p);
    return map;
  }, [remembered, products.data]);
  const rememberProduct = useCallback(
    (p: ProductOption) => setRemembered((list) => (list.some((x) => x.id === p.id) ? list : [...list, p])),
    [],
  );
  const selectedBank = banks.data?.data.find((b) => b.id === values.bankDetailId);

  const goodsCents = (values.items ?? []).reduce(
    (s, i) => s + lineTotalCents(Number(i?.quantity) || 0, Number(i?.sellingPriceUsd) || 0),
    0,
  );
  // Matches the API: freight only counts toward C&F while its section is on.
  const freightCents = values.showFreight ? toCents(Number(values.airFreight) || 0) : 0;
  const cnfCents = goodsCents + freightCents;

  const save = useMutation({
    mutationFn: (input: DocumentFormValues) =>
      isEdit
        ? api.put<{ id: string; quotationNumber?: string; orderNumber?: string }>(`${cfg.apiBase}/${existing.id}`, input)
        : api.post<{ id: string; quotationNumber?: string; orderNumber?: string }>(cfg.apiBase, input),
    onSuccess: (saved) => {
      const number = saved.quotationNumber ?? saved.orderNumber ?? "";
      toast.success(isEdit ? `${number} updated` : `${cfg.title} ${number} created`);
      void queryClient.invalidateQueries({ queryKey: [cfg.queryKey] });
      void queryClient.invalidateQueries({ queryKey: ["last-price"] });
      void queryClient.invalidateQueries({ queryKey: ["last-cost"] });
      void queryClient.invalidateQueries({ queryKey: ["revisions"] });
      router.push(cfg.href(saved.id));
    },
    onError: (err) => showError(errorMessage(err), `Could not save ${cfg.label}`),
  });

  // Guards against a double click creating two records before `isPending` re-renders the button.
  const savingRef = useRef(false);
  function saveExplicitly() {
    if (step !== STEPS.length - 1 || savingRef.current || save.isPending) return;
    savingRef.current = true;
    void handleSubmit(
      // Stays locked after success (the page navigates to the saved document); unlocks on error.
      (v) => save.mutate(v, { onError: () => (savingRef.current = false) }),
      () => (savingRef.current = false),
    )();
  }

  async function goTo(target: number) {
    if (target > step) {
      for (let s = step; s < target; s++) {
        const valid = await trigger(STEP_FIELDS[s]);
        if (!valid) {
          if (s === STEP.products && getValues("items").length > 0) {
            const fields = ["price", "quantity", getValues("showMfd") && "MFD", getValues("showExp") && "EXP"].filter(Boolean);
            toast.error(`Please fill in ${fields.join(", ")} for all products before proceeding.`);
          }
          // An error inside a switched-off section would be invisible — switch it back on.
          for (const { toggle, fields } of SECTIONS) {
            if (fields.some((f) => form.getFieldState(f).error)) setValue(toggle, true, { shouldDirty: true });
          }
          setStep(s);
          return;
        }
      }
    }
    setStep(target);
    setFurthest((f) => Math.max(f, target));
  }

  // A customer created from the Customer step is picked straight away (refetch first so the
  // combobox and summary card know it); the number preview follows the new customerId.
  async function onCustomerCreated(customer: Customer) {
    await customers.refetch();
    setValue("customerId", customer.id, { shouldDirty: true, shouldValidate: true });
  }

  if (isAllCompanies) {
    return (
      <div className="space-y-6">
        <PageHeader title={cfg.newTitle} />
        <SelectCompanyNotice what={`${cfg.label}s`} />
      </div>
    );
  }

  const sectionToggle = (
    name: "showFreight" | "showBankDetails" | "showOtherDetails",
    label: string,
    description: string,
    children: ReactNode,
  ) => (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <SectionToggle label={label} description={description} enabled={field.value} onChange={field.onChange}>
          {children}
        </SectionToggle>
      )}
    />
  );

  return (
    <div className="space-y-6">
      <div>
        <Button variant="ghost" size="sm" asChild className="-ml-2 text-muted-foreground">
          <Link href={isEdit ? cfg.href(existing.id) : cfg.listHref}>
            <ArrowLeft />
            {isEdit ? existing.number : cfg.listLabel}
          </Link>
        </Button>
        <PageHeader
          title={isEdit ? `Edit ${existing.number}` : cfg.newTitle}
          description={
            isEdit
              ? `${existing.companyName} · Revision ${existing.revisionNumber}`
              : `${currentCompany?.name ?? ""} · ${
                  previewNumber ? `Will be saved as ${previewNumber}` : "The number is based on the customer's code"
                }`
          }
        />
        {isEdit && (
          <p className="mt-2 flex items-center gap-1.5 text-sm text-text-secondary">
            <History className="size-4 text-text-muted" />
            {editNote(existing)}
          </p>
        )}
      </div>

      {/* Step indicator */}
      <ol className="flex flex-wrap items-center gap-2">
        {STEPS.map((label, i) => (
          <li key={label} className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void goTo(i)}
              disabled={i > furthest + 1}
              className={cn(
                "flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition-colors",
                i === step && "border-primary bg-primary text-primary-foreground",
                i < step && "border-primary/40 bg-primary-light text-primary",
                i > step && "text-text-secondary hover:bg-muted disabled:opacity-50",
              )}
            >
              <span className="flex size-5 items-center justify-center rounded-full bg-background/20 font-mono text-xs">
                {i < step ? <Check className="size-3.5" /> : i + 1}
              </span>
              {label}
            </button>
            {i < STEPS.length - 1 && <span className="h-px w-4 bg-border" />}
          </li>
        ))}
      </ol>

      <form
        // Never save on a native submit: the record is created/updated only by the explicit
        // Create / Save button on the Preview step (see saveExplicitly).
        onSubmit={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          // Enter in an input must not submit the wizard early.
          if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") e.preventDefault();
        }}
        noValidate
      >
        {/* The products step has a sticky side panel, which overflow-hidden would break. */}
        <Card className={cn(step === STEP.products && "overflow-visible")}>
          <CardContent className="pt-6">
            {step === STEP.customer && (
              <div className="max-w-xl space-y-4">
                <FormField
                  label="Customer"
                  htmlFor="customerId"
                  error={errors.customerId?.message}
                  hint={isEdit ? "The customer can't be changed — its code is part of the number." : undefined}
                  required
                >
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <Controller
                        control={control}
                        name="customerId"
                        render={({ field }) => (
                          <EntityCombobox
                            id="customerId"
                            value={field.value}
                            onChange={field.onChange}
                            options={customerOptions}
                            placeholder={customers.isLoading ? "Loading customers…" : "Select customer"}
                            searchPlaceholder="Search customers…"
                            emptyText={
                              customerOptions.length > 0
                                ? "No matching customer."
                                : canAddCustomer
                                  ? "No customers yet —"
                                  : "No customers yet. Add one on the Customers page."
                            }
                            emptyAction={
                              canAddCustomer
                                ? {
                                    label: customerOptions.length > 0 ? "Add a new customer" : "add one",
                                    onSelect: () => setCustomerSheetOpen(true),
                                  }
                                : undefined
                            }
                            invalid={!!errors.customerId}
                            disabled={isEdit}
                          />
                        )}
                      />
                    </div>
                    {canAddCustomer && (
                      <Button
                        type="button"
                        variant="ghost"
                        className="shrink-0 text-primary hover:text-primary"
                        onClick={() => setCustomerSheetOpen(true)}
                      >
                        <Plus />
                        New customer
                      </Button>
                    )}
                  </div>
                </FormField>
                {selectedCustomer && (
                  <div className="rounded-lg border bg-muted/40 p-4 text-sm">
                    <div className="font-medium">{selectedCustomer.businessName || selectedCustomer.name}</div>
                    {selectedCustomer.businessName && <div className="text-text-secondary">{selectedCustomer.name}</div>}
                    <div className="mt-2 grid gap-1 text-xs text-text-secondary">
                      <span>
                        {selectedCustomer.customerNumber} · Code <span className="font-mono">{selectedCustomer.code}</span>
                      </span>
                      {[selectedCustomer.address, selectedCustomer.city, selectedCustomer.country].filter(Boolean).join(", ")}
                      {selectedCustomer.phone && <span>{selectedCustomer.phone}</span>}
                    </div>
                  </div>
                )}
              </div>
            )}

            {step === STEP.products && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg bg-muted px-4 py-2">
                  <span className="flex items-center gap-1.5 text-sm text-text-secondary">
                    <Printer className="size-4 text-text-muted" />
                    Print options:
                  </span>
                  {PRINT_OPTIONS.map(([name, label]) => (
                    <Controller
                      key={name}
                      control={control}
                      name={name}
                      render={({ field }) => (
                        <div className="flex items-center gap-2">
                          <Switch id={name} checked={field.value} onCheckedChange={field.onChange} />
                          <Label htmlFor={name} className="text-sm font-normal text-text-secondary">
                            {label}
                          </Label>
                        </div>
                      )}
                    />
                  ))}
                  <span className="text-xs text-text-muted">
                    Columns switched off are neither printed nor required. Once batches are assigned, their MFD/EXP
                    always print.
                  </span>
                </div>
                <p className="text-sm text-text-secondary">
                  {values.showMfd || values.showExp ? "Enter MFD/EXP as quoted to the customer. " : ""}Batches are
                  assigned later by the warehouse. Prices load from this customer&apos;s last quotation or proforma
                  invoice when available.
                </p>
                <QuotationItemsEditor
                  control={control}
                  register={register}
                  setValue={setValue}
                  getValues={getValues}
                  errors={errors}
                  customerId={values.customerId}
                  productById={productById}
                  onRememberProduct={rememberProduct}
                  documentLabel={cfg.label}
                />
              </div>
            )}

            {step === STEP.sections && (
              <div className="max-w-3xl space-y-4">
                <p className="text-sm text-text-secondary">{cfg.sectionsHint}</p>
                {sectionToggle(
                  "showFreight",
                  "Freight & C&F",
                  "Air freight, handling & documentation charges and the C&F destination.",
                  <div className="grid gap-4 md:grid-cols-2">
                    <FormField
                      label="Air freight, handling & documentation charges (USD)"
                      htmlFor="airFreight"
                      error={errors.airFreight?.message}
                    >
                      <Input
                        id="airFreight"
                        type="number"
                        min={0}
                        step="0.01"
                        className="font-mono"
                        {...register("airFreight", { valueAsNumber: true })}
                      />
                    </FormField>
                    <FormField label="C&F destination" htmlFor="cnfDestination" error={errors.cnfDestination?.message}>
                      <Input id="cnfDestination" placeholder="e.g. Nairobi" {...register("cnfDestination")} />
                    </FormField>
                  </div>,
                )}
                {sectionToggle(
                  "showBankDetails",
                  "Bank details",
                  "The bank account the customer pays into.",
                  <FormField
                    label="Bank account"
                    htmlFor="bankDetailId"
                    error={errors.bankDetailId?.message}
                    hint={
                      banks.data?.totalCount === 0
                        ? "No bank accounts for this company yet — add one under Bank Accounts."
                        : undefined
                    }
                  >
                    <Controller
                      control={control}
                      name="bankDetailId"
                      render={({ field }) => (
                        <EntityCombobox
                          id="bankDetailId"
                          value={field.value}
                          onChange={field.onChange}
                          options={(banks.data?.data ?? []).map((b) => ({
                            value: b.id,
                            label: b.bankName,
                            hint: b.accountNumber,
                          }))}
                          placeholder="Select bank account"
                          noneLabel="— No bank account —"
                        />
                      )}
                    />
                  </FormField>,
                )}
                {sectionToggle(
                  "showOtherDetails",
                  "Notes & other details",
                  "Payment terms, marks and notes.",
                  <div className="grid gap-4 md:grid-cols-2">
                    <FormField label="Payment terms" htmlFor="paymentTerms" error={errors.paymentTerms?.message}>
                      <Input id="paymentTerms" placeholder="e.g. 100% advance" {...register("paymentTerms")} />
                    </FormField>
                    <FormField label="Marks" htmlFor="marks" error={errors.marks?.message}>
                      <Input id="marks" {...register("marks")} />
                    </FormField>
                    <FormField label="Notes" htmlFor="notes" error={errors.notes?.message} className="md:col-span-2">
                      <Textarea id="notes" rows={3} {...register("notes")} />
                    </FormField>
                  </div>,
                )}

                {/* Party & signature fields — optional on PIs, hidden for quotations */}
                {mode === "proforma" && (
                  <Card className="border-dashed">
                    <CardHeader className="px-4 pb-2">
                      <CardTitle className="text-sm font-medium">
                        Parties &amp; signature{" "}
                        <span className="font-normal text-text-muted">(optional)</span>
                      </CardTitle>
                      <p className="text-xs text-text-muted">
                        Pre-fill consignee, notify party and signature here so they carry over to the
                        commercial invoice. Any field left blank will auto-populate from the customer
                        record or the latest invoice at finalize.
                      </p>
                    </CardHeader>
                    <CardContent className="space-y-6 px-4 pb-4">
                      {/* Consignee */}
                      <fieldset className="space-y-3">
                        <legend className="text-xs font-medium tracking-wide text-text-secondary uppercase">
                          Consignee
                        </legend>
                        <div className="grid gap-3 md:grid-cols-2">
                          <FormField label="Name" htmlFor="consigneeName">
                            <Input
                              id="consigneeName"
                              placeholder="Company / person name"
                              {...register("consigneeName" as FieldPath<DocumentFormValues>)}
                            />
                          </FormField>
                          <FormField label="Country" htmlFor="consigneeCountry">
                            <Input
                              id="consigneeCountry"
                              placeholder="e.g. Kenya"
                              {...register("consigneeCountry" as FieldPath<DocumentFormValues>)}
                            />
                          </FormField>
                          <FormField label="Address" htmlFor="consigneeAddress" className="md:col-span-2">
                            <Textarea
                              id="consigneeAddress"
                              rows={2}
                              {...register("consigneeAddress" as FieldPath<DocumentFormValues>)}
                            />
                          </FormField>
                          <FormField label="Phone" htmlFor="consigneePhone">
                            <Input
                              id="consigneePhone"
                              {...register("consigneePhone" as FieldPath<DocumentFormValues>)}
                            />
                          </FormField>
                          <FormField label="Email" htmlFor="consigneeEmail">
                            <Input
                              id="consigneeEmail"
                              type="email"
                              {...register("consigneeEmail" as FieldPath<DocumentFormValues>)}
                            />
                          </FormField>
                        </div>
                      </fieldset>

                      {/* Notify party */}
                      <fieldset className="space-y-3">
                        <legend className="text-xs font-medium tracking-wide text-text-secondary uppercase">
                          Notify party
                        </legend>
                        <div className="grid gap-3 md:grid-cols-2">
                          <FormField label="Name" htmlFor="notifyName">
                            <Input
                              id="notifyName"
                              {...register("notifyName" as FieldPath<DocumentFormValues>)}
                            />
                          </FormField>
                          <FormField label="Contact person" htmlFor="notifyContactPerson">
                            <Input
                              id="notifyContactPerson"
                              {...register("notifyContactPerson" as FieldPath<DocumentFormValues>)}
                            />
                          </FormField>
                          <FormField label="Address" htmlFor="notifyAddress" className="md:col-span-2">
                            <Textarea
                              id="notifyAddress"
                              rows={2}
                              {...register("notifyAddress" as FieldPath<DocumentFormValues>)}
                            />
                          </FormField>
                          <FormField label="Country" htmlFor="notifyCountry">
                            <Input
                              id="notifyCountry"
                              {...register("notifyCountry" as FieldPath<DocumentFormValues>)}
                            />
                          </FormField>
                          <FormField label="Phone" htmlFor="notifyPhone">
                            <Input
                              id="notifyPhone"
                              {...register("notifyPhone" as FieldPath<DocumentFormValues>)}
                            />
                          </FormField>
                        </div>
                      </fieldset>

                      {/* Ordering party */}
                      <fieldset className="space-y-3">
                        <legend className="text-xs font-medium tracking-wide text-text-secondary uppercase">
                          Ordering party
                        </legend>
                        <div className="grid gap-3 md:grid-cols-2">
                          <FormField label="Name" htmlFor="orderingName">
                            <Input
                              id="orderingName"
                              {...register("orderingName" as FieldPath<DocumentFormValues>)}
                            />
                          </FormField>
                          <FormField label="Country" htmlFor="orderingCountry">
                            <Input
                              id="orderingCountry"
                              {...register("orderingCountry" as FieldPath<DocumentFormValues>)}
                            />
                          </FormField>
                          <FormField label="Address" htmlFor="orderingAddress" className="md:col-span-2">
                            <Textarea
                              id="orderingAddress"
                              rows={2}
                              {...register("orderingAddress" as FieldPath<DocumentFormValues>)}
                            />
                          </FormField>
                          <FormField label="Phone" htmlFor="orderingPhone">
                            <Input
                              id="orderingPhone"
                              {...register("orderingPhone" as FieldPath<DocumentFormValues>)}
                            />
                          </FormField>
                        </div>
                      </fieldset>

                      {/* Signature */}
                      <fieldset className="space-y-3">
                        <legend className="text-xs font-medium tracking-wide text-text-secondary uppercase">
                          Signature
                        </legend>
                        <Controller
                          control={control}
                          name={"signatureId" as FieldPath<DocumentFormValues>}
                          render={({ field }) => (
                            <SignaturePicker
                              value={(field.value as string) ?? ""}
                              onChange={field.onChange}
                            />
                          )}
                        />
                      </fieldset>
                    </CardContent>
                  </Card>
                )}

                <Totals goodsCents={goodsCents} values={values} cnfCents={cnfCents} className="ml-auto max-w-sm" />
              </div>
            )}

            {step === STEP.preview && (
              <div className="space-y-6">
                <div className="grid gap-4 md:grid-cols-3">
                  <PreviewBlock title="Customer">
                    <div className="font-medium">{selectedCustomer?.businessName || selectedCustomer?.name}</div>
                    <div className="text-text-secondary">
                      {[selectedCustomer?.address, selectedCustomer?.city, selectedCustomer?.country].filter(Boolean).join(", ")}
                    </div>
                  </PreviewBlock>
                  <PreviewBlock title="Freight & C&F">
                    {values.showFreight ? (
                      <>
                        <div>C&F {values.cnfDestination || "—"}</div>
                        <div className="text-text-secondary">{SHIPPING_MODE}</div>
                      </>
                    ) : (
                      <NotIncluded />
                    )}
                  </PreviewBlock>
                  <PreviewBlock title="Bank & print options">
                    {values.showBankDetails ? (
                      <div>{selectedBank ? `${selectedBank.bankName} · ${selectedBank.accountNumber}` : "No bank account selected"}</div>
                    ) : (
                      <NotIncluded />
                    )}
                    <div className="text-text-secondary">
                      {[values.showGenericName && "Generic name", values.showMfd && "MFD", values.showExp && "EXP"]
                        .filter(Boolean)
                        .join(", ") || "No optional columns"}
                    </div>
                  </PreviewBlock>
                </div>

                {mode === "proforma" && <PartiesPreview values={values} signatures={signatureList.data} />}

                <div className="overflow-x-auto rounded-lg border">
                  <table className="w-full text-sm">
                    <thead className="bg-muted text-xs text-text-secondary">
                      <tr>
                        <th className="px-3 py-2 text-left font-medium">#</th>
                        <th className="px-3 py-2 text-left font-medium">Product</th>
                        <th className="px-3 py-2 text-left font-medium">MNF</th>
                        {values.showMfd && <th className="px-3 py-2 text-left font-medium">MFD</th>}
                        {values.showExp && <th className="px-3 py-2 text-left font-medium">EXP</th>}
                        <th className="px-3 py-2 text-right font-medium">Qty</th>
                        <th className="px-3 py-2 text-right font-medium">Unit price</th>
                        <th className="px-3 py-2 text-right font-medium">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(values.items ?? []).map((item, i) => {
                        const p = productById.get(item.productId);
                        return (
                          <tr key={i} className="border-t">
                            <td className="px-3 py-2 font-mono text-xs text-text-muted">{i + 1}</td>
                            <td className="px-3 py-2">
                              <div className="font-medium">{p?.brandName ?? "—"}</div>
                              {values.showGenericName && p?.genericName && (
                                <div className="text-xs text-text-secondary">{p.genericName}</div>
                              )}
                            </td>
                            <td className="px-3 py-2 text-text-secondary">{p?.manufacturerName ?? "—"}</td>
                            {values.showMfd && <td className="px-3 py-2 font-mono text-xs">{monYY(item.mfd)}</td>}
                            {values.showExp && <td className="px-3 py-2 font-mono text-xs">{monYY(item.exp)}</td>}
                            <td className="px-3 py-2 text-right font-mono">
                              {Number(item.quantity).toLocaleString()} {item.unit}
                            </td>
                            <td className="px-3 py-2 text-right font-mono">{formatUsd(item.sellingPriceUsd)}</td>
                            <td className="px-3 py-2 text-right font-mono">
                              {formatUsd(lineTotalCents(Number(item.quantity) || 0, Number(item.sellingPriceUsd) || 0) / 100)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <Totals goodsCents={goodsCents} values={values} cnfCents={cnfCents} className="ml-auto max-w-sm" />
                {values.showOtherDetails && (values.paymentTerms || values.marks || values.notes) && (
                  <PreviewBlock title="Notes & other details">
                    {values.paymentTerms && <div>Terms: {values.paymentTerms}</div>}
                    {values.marks && <div className="text-text-secondary">Marks: {values.marks}</div>}
                    {values.notes && <p className="whitespace-pre-wrap text-text-secondary">{values.notes}</p>}
                  </PreviewBlock>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        <div className="mt-4 flex justify-between">
          <Button type="button" variant="outline" onClick={() => setStep((s) => s - 1)} disabled={step === 0}>
            <ArrowLeft />
            Back
          </Button>
          {/* Distinct keys: React must not reuse the Next <button> as the Create button. A real click on
              Next used to land on the same element after it had become type="submit" (step change
              flushed before the browser's default action), which created the record on "Preview". */}
          {step < STEPS.length - 1 ? (
            <Button key="next" type="button" onClick={() => void goTo(step + 1)}>
              Next
              <ArrowRight />
            </Button>
          ) : (
            <Button key="save" type="button" disabled={save.isPending} onClick={saveExplicitly}>
              {save.isPending && <Loader2 className="animate-spin" />}
              {isEdit ? "Save changes" : `Create ${cfg.label}`}
            </Button>
          )}
        </div>
      </form>

      {canAddCustomer && (
        <CustomerFormSheet
          open={customerSheetOpen}
          onOpenChange={setCustomerSheetOpen}
          onSaved={(customer) => void onCustomerCreated(customer)}
        />
      )}
    </div>
  );
}

function NotIncluded() {
  return <div className="text-text-muted italic">Not included</div>;
}

/** PI Preview step: parties and signature as they will be saved (blank parties are filled at finalize). */
function PartiesPreview({ values, signatures }: { values: DocumentFormValues; signatures: Signature[] | undefined }) {
  const v = values as DocumentFormValues & Partial<PartyFieldsInput>;
  const party = (name?: string, ...rest: (string | undefined)[]) =>
    name || rest.some(Boolean) ? (
      <>
        <div className="font-medium">{name || "—"}</div>
        <div className="text-text-secondary">{rest.filter(Boolean).join(", ")}</div>
      </>
    ) : (
      <div className="text-text-muted">Filled in when the invoice is created</div>
    );
  const signature = v.signatureId ? signatures?.find((s) => s.id === v.signatureId) : undefined;
  return (
    <div className="grid gap-4 md:grid-cols-4">
      <PreviewBlock title="Consignee">{party(v.consigneeName, v.consigneeAddress, v.consigneeCountry)}</PreviewBlock>
      <PreviewBlock title="Notify party">{party(v.notifyName || v.notifyContactPerson, v.notifyAddress, v.notifyCountry)}</PreviewBlock>
      <PreviewBlock title="Ordering party">{party(v.orderingName, v.orderingAddress, v.orderingCountry)}</PreviewBlock>
      <PreviewBlock title="E-signature">
        {v.signatureId ? (
          <div className="flex items-center gap-2">
            {signature?.url && (
              // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL
              <img src={signature.url} alt="" className="max-h-10 max-w-24 rounded bg-paper object-contain" />
            )}
            <span className="font-medium">{signature?.label ?? "Selected"}</span>
          </div>
        ) : (
          <div className="text-text-muted">None selected</div>
        )}
      </PreviewBlock>
    </div>
  );
}

function PreviewBlock({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="gap-2 py-4">
      <CardHeader className="px-4">
        <CardTitle className="text-xs font-medium tracking-wide text-text-secondary uppercase">{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-0.5 px-4 text-sm">{children}</CardContent>
    </Card>
  );
}

function Totals({
  goodsCents,
  cnfCents,
  values,
  className,
}: {
  goodsCents: number;
  cnfCents: number;
  values: DocumentFormValues;
  className?: string;
}) {
  const row = (label: string, amount: number, strong?: boolean) => (
    <div className={cn("flex justify-between py-1", strong && "border-t pt-2 font-semibold")}>
      <span>{label}</span>
      <span className="font-mono">{formatUsd(amount)}</span>
    </div>
  );
  return (
    <div className={cn("rounded-lg border bg-muted/30 p-4 text-sm", className)}>
      {row(TOTAL_LABELS.subTotal, goodsCents / 100)}
      {values.showFreight &&
        row(TOTAL_LABELS.charges, Number(values.airFreight) || 0)}
      {row(
        values.showFreight ? cnfTotalLabel(values.cnfDestination) : "Total",
        cnfCents / 100,
        true,
      )}
    </div>
  );
}
