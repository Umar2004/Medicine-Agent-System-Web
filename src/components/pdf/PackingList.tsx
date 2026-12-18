import {
  CompanyBrand,
  docDate,
  PdfDocument,
  SignatureBlock,
  StampBlock,
  type PdfSignature,
  type PdfStamp,
} from "@/components/pdf/PdfLayout";
import type { CompanyProfile } from "@/lib/company-profile";

/**
 * Printed columns only (audit/08 §6.7a): no batch, supplier, GRN or cost. Built explicitly in
 * `packingListPdf` (src/lib/pdf-documents.ts).
 */
export interface PackingListData {
  /** The invoice number, or the PI number before the invoice exists. */
  documentNumber: string;
  /** Typed reference, else `AIR SHIPMENT {documentNumber}`. */
  shipmentReference: string;
  date: string | null;
  totalCartons: string | null;
  containerInfo: string | null;
  grossWeightKg: number | null;
  netWeightKg: number | null;
  cbm: number | null;
  marks: string | null;
  /** In print order. `sharesCarton` = in the same carton(s) as the line above (Phase 9a: no carton no. of its own). */
  items: { cartonNo: string | null; sharesCarton: boolean; description: string | null; packingDetails: string | null }[];
  /** Phase 9a: the packing list's own e-signature and stamp (prefilled from the PI); null → not printed. */
  signature: PdfSignature | null;
  stamp: PdfStamp | null;
}

const num = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** Carton groups (Phase 9a): a carton line and the sub-lines under it share one merged Carton No cell. */
function cartonGroups(items: PackingListData["items"]) {
  const groups: { cartonNo: string | null; items: PackingListData["items"] }[] = [];
  for (const item of items) {
    const last = groups.at(-1);
    if (item.sharesCarton && last) last.items.push(item);
    else groups.push({ cartonNo: item.cartonNo, items: [item] });
  }
  return groups;
}

/**
 * A4 portrait packing list in the layout of the client's sample (audit/08 §6.10): "PACKING LIST", the shipment
 * reference centred, bold and underlined, the 3-column table, the summary block and the date bottom-left.
 */
export function PackingList({ company, data }: { company: CompanyProfile; data: PackingListData }) {
  // One line each, like the client's sample: label · ":" · bold value, in aligned columns.
  const summary: [string, string][] = [];
  const total = [data.totalCartons, data.containerInfo].filter(Boolean).join(" - ");
  if (total) summary.push(["Total Number of Cartons", total]);
  if (data.grossWeightKg !== null) summary.push(["Gross Weight", `${num(data.grossWeightKg)} KG`]);
  if (data.netWeightKg !== null) summary.push(["Net Weight", `${num(data.netWeightKg)} KG`]);
  if (data.cbm !== null) summary.push(["CBM", `${num(data.cbm)}CBM`]);
  if (data.marks) summary.push(["Marks", data.marks]);

  return (
    <PdfDocument title={`Packing list ${data.documentNumber}`}>
      <div className="header">
        <CompanyBrand company={company} />
      </div>

      <p className="pl-title">PACKING LIST</p>
      <p className="pl-ref">{data.shipmentReference}</p>

      <table className="items">
        <thead>
          <tr>
            <th className="center">Carton No</th>
            <th>Description of Item</th>
            <th>Packing Details</th>
          </tr>
        </thead>
        <tbody>
          {cartonGroups(data.items).map((group, g) =>
            group.items.map((item, i) => (
              <tr key={`${g}-${i}`}>
                {i === 0 && (
                  <td className="center nowrap middle" rowSpan={group.items.length}>
                    {group.cartonNo ?? ""}
                  </td>
                )}
                <td>{item.description ?? ""}</td>
                <td className="nowrap">{item.packingDetails ?? ""}</td>
              </tr>
            )),
          )}
        </tbody>
      </table>

      {summary.length > 0 && (
        <table className="pl-summary">
          <tbody>
            {summary.map(([k, v]) => (
              <tr key={k}>
                <td className="label">{k}</td>
                <td className="colon">:</td>
                <td>
                  <strong>{v}</strong>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="footer-row">
        <div>{data.date ? docDate(data.date) : ""}</div>
        <StampBlock stamp={data.stamp} />
        <SignatureBlock signature={data.signature} text={`For ${company.name}`} />
      </div>
    </PdfDocument>
  );
}
