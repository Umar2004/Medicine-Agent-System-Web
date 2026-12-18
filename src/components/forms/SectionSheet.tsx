"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";
import { FormField } from "@/components/forms/FormField";
import { SignaturePicker } from "@/components/forms/SignaturePicker";
import { StampPicker } from "@/components/forms/StampPicker";
import { EntityCombobox } from "@/components/shared/EntityCombobox";
import { FormSheet } from "@/components/shared/FormSheet";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useCompany } from "@/hooks/use-company";
import { showError } from "@/lib/alerts";
import { api, errorMessage } from "@/lib/api-client";
import {
  bankSectionSchema,
  otherSectionSchema,
  signatureSectionSchema,
  stampSectionSchema,
  type DocumentSectionKind,
  type OrderSectionsInput,
} from "@/lib/validations/sections";
import type { BankAccount } from "@/types/entities";

/** Current values of the sections the sheet edits. */
export interface SectionValuesNow {
  bankDetailId: string | null;
  paymentTerms: string | null;
  marks: string | null;
  notes: string | null;
  signatureId?: string | null;
  stampId?: string | null;
}

export const SECTION_TITLES: Record<DocumentSectionKind, string> = {
  bank: "bank details",
  other: "notes & other details",
  signature: "e-signature",
  stamp: "company stamp",
};

/**
 * Phase 7c: fill in one optional section of a QT / PI without "Revise" (`PATCH {endpoint}`). Saving turns the
 * section ON; no revision, no status change. The response is the updated document, put straight into `detailKey`.
 */
export function SectionSheet<T>({
  kind,
  open,
  onOpenChange,
  endpoint,
  detailKey,
  listKey,
  current,
  documentName,
}: {
  kind: DocumentSectionKind | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  endpoint: string;
  detailKey: readonly unknown[];
  /** Lists to refresh in the background ("orders" / "quotations"). */
  listKey: string;
  current: SectionValuesNow;
  /** "proforma invoice" / "quotation" — for the sheet description. */
  documentName: string;
}) {
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (body: OrderSectionsInput) => api.patch<T>(endpoint, body),
    onSuccess: (doc, body) => {
      queryClient.setQueryData(detailKey, doc);
      void queryClient.invalidateQueries({
        queryKey: [listKey],
        predicate: (q) => q.queryKey.join("/") !== detailKey.join("/"),
      });
      toast.success(`${capitalize(SECTION_TITLES[body.section])} saved — no revision needed`);
      onOpenChange(false);
    },
    onError: (err) => showError(errorMessage(err), "Could not save"),
  });

  const common = {
    open,
    onOpenChange,
    description: `Added to this ${documentName} as it is — no new revision, the status stays the same.`,
    isPending: save.isPending,
    onSave: (body: OrderSectionsInput) => save.mutate(body),
  };
  if (kind === "bank") return <BankForm {...common} current={current} />;
  if (kind === "other") return <OtherForm {...common} current={current} />;
  if (kind === "signature") return <SignatureForm {...common} current={current} />;
  if (kind === "stamp") return <StampForm {...common} current={current} />;
  return null;
}

interface FormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  description: string;
  isPending: boolean;
  onSave: (body: OrderSectionsInput) => void;
  current: SectionValuesNow;
}

function BankForm({ open, onOpenChange, description, isPending, onSave, current }: FormProps) {
  const { companyId } = useCompany();
  const banks = useQuery({
    queryKey: ["bank-details", companyId, "options"],
    queryFn: () => api.list<BankAccount>("/api/bank-details", { pageSize: 200 }),
    enabled: open && !!companyId,
    staleTime: 60_000,
  });
  const defaults = (): z.input<typeof bankSectionSchema> => ({ section: "bank", bankDetailId: current.bankDetailId ?? "" });
  const { control, handleSubmit, reset, formState } = useForm<z.input<typeof bankSectionSchema>, unknown, z.output<typeof bankSectionSchema>>({
    resolver: zodResolver(bankSectionSchema),
    defaultValues: defaults(),
  });
  useEffect(() => {
    if (open) reset(defaults());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when the sheet opens
  }, [open]);

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title={current.bankDetailId ? "Bank details" : "Add bank details"}
      description={description}
      formId="section-bank-form"
      onSubmit={handleSubmit(onSave)}
      submitLabel="Save bank details"
      isPending={isPending}
    >
      <FormField label="Bank account" htmlFor="bankDetailId" error={formState.errors.bankDetailId?.message} required>
        <Controller
          control={control}
          name="bankDetailId"
          render={({ field }) => (
            <EntityCombobox
              id="bankDetailId"
              value={field.value}
              onChange={field.onChange}
              options={(banks.data?.data ?? []).map((b) => ({ value: b.id, label: b.bankName, hint: b.accountNumber }))}
              placeholder={banks.isLoading ? "Loading…" : "Select a bank account"}
              emptyText="No bank accounts for this company yet — add one under Bank accounts."
              invalid={!!formState.errors.bankDetailId}
            />
          )}
        />
      </FormField>
    </FormSheet>
  );
}

function OtherForm({ open, onOpenChange, description, isPending, onSave, current }: FormProps) {
  const defaults = (): z.input<typeof otherSectionSchema> => ({
    section: "other",
    paymentTerms: current.paymentTerms ?? "",
    marks: current.marks ?? "",
    notes: current.notes ?? "",
  });
  const { register, handleSubmit, reset, formState } = useForm<z.input<typeof otherSectionSchema>, unknown, z.output<typeof otherSectionSchema>>({
    resolver: zodResolver(otherSectionSchema),
    defaultValues: defaults(),
  });
  const { errors } = formState;
  useEffect(() => {
    if (open) reset(defaults());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when the sheet opens
  }, [open]);

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title={current.paymentTerms || current.marks || current.notes ? "Notes & other details" : "Add notes & other details"}
      description={description}
      formId="section-other-form"
      onSubmit={handleSubmit(onSave)}
      submitLabel="Save details"
      isPending={isPending}
    >
      <FormField label="Payment terms" htmlFor="paymentTerms" error={errors.paymentTerms?.message} required>
        <Input id="paymentTerms" autoFocus {...register("paymentTerms")} />
      </FormField>
      <FormField label="Marks" htmlFor="marks" error={errors.marks?.message}>
        <Input id="marks" {...register("marks")} />
      </FormField>
      <FormField label="Notes" htmlFor="notes" error={errors.notes?.message}>
        <Textarea id="notes" rows={4} {...register("notes")} />
      </FormField>
    </FormSheet>
  );
}

function SignatureForm({ open, onOpenChange, description, isPending, onSave, current }: FormProps) {
  const defaults = (): z.input<typeof signatureSectionSchema> => ({ section: "signature", signatureId: current.signatureId ?? "" });
  const { control, handleSubmit, reset, formState } = useForm<
    z.input<typeof signatureSectionSchema>,
    unknown,
    z.output<typeof signatureSectionSchema>
  >({
    resolver: zodResolver(signatureSectionSchema),
    defaultValues: defaults(),
  });
  useEffect(() => {
    if (open) reset(defaults());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when the sheet opens
  }, [open]);

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title={current.signatureId ? "E-signature" : "Add e-signature"}
      description={`${description} The signature is printed on the invoice.`}
      formId="section-signature-form"
      onSubmit={handleSubmit(onSave)}
      submitLabel="Save signature"
      isPending={isPending}
    >
      <Controller
        control={control}
        name="signatureId"
        render={({ field }) => <SignaturePicker value={field.value} onChange={(v) => field.onChange(v)} />}
      />
      {formState.errors.signatureId && <p className="text-xs text-destructive">{formState.errors.signatureId.message}</p>}
    </FormSheet>
  );
}

/** Phase 9a: the company stamp, printed centred in the footer (carried to the invoice at finalize). */
function StampForm({ open, onOpenChange, description, isPending, onSave, current }: FormProps) {
  const defaults = (): z.input<typeof stampSectionSchema> => ({ section: "stamp", stampId: current.stampId ?? "" });
  const { control, handleSubmit, reset, formState } = useForm<z.input<typeof stampSectionSchema>, unknown, z.output<typeof stampSectionSchema>>({
    resolver: zodResolver(stampSectionSchema),
    defaultValues: defaults(),
  });
  useEffect(() => {
    if (open) reset(defaults());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when the sheet opens
  }, [open]);

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title={current.stampId ? "Company stamp" : "Add company stamp"}
      description={`${description} The stamp is printed centred in the footer, here and on the invoice.`}
      formId="section-stamp-form"
      onSubmit={handleSubmit(onSave)}
      submitLabel="Save stamp"
      isPending={isPending}
    >
      <Controller
        control={control}
        name="stampId"
        render={({ field }) => <StampPicker value={field.value} onChange={(v) => field.onChange(v)} />}
      />
      {formState.errors.stampId && <p className="text-xs text-destructive">{formState.errors.stampId.message}</p>}
    </FormSheet>
  );
}

function capitalize(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
