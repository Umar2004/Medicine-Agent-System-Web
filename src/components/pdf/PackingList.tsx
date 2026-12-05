import { CompanyBrand, docDate, PdfDocument } from "@/components/pdf/PdfLayout";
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
  items: { cartonStart: number | null; cartonEnd: number | null; description: string | null; packingDetails: string | null }[];
}

const num = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

function cartons(item: PackingListData["items"][number]) {
  if (item.cartonStart !== null && item.cartonEnd !== null) return `${item.cartonStart} - ${item.cartonEnd}`;
  return String(item.cartonStart ?? item.cartonEnd ?? "");
}

/**
 * A4 portrait packing list in the layout of the client's sample (audit/08 §6.10): "PACKING LIST", the shipment
 * reference centred, bold and underlined, the 3-column table, the summary block and the date bottom-left.
 */
export function PackingList({ company, data }: { company: CompanyProfile; data: PackingListData }) {
  const summary: [string, string][] = [];
  const total = [data.totalCartons, data.containerInfo].filter(Boolean).join(" - ");
  if (total) summary.push(["Total Number of Cartons", total]);
  const weights: [string, string][] = [];
  if (data.grossWeightKg !== null) weights.push(["Gross Weight", `${num(data.grossWeightKg)} KG`]);
  if (data.netWeightKg !== null) weights.push(["Net Weight", `${num(data.netWeightKg)} KG`]);
  if (data.cbm !== null) weights.push(["CBM", `${num(data.cbm)}CBM`]);
  if (data.marks) weights.push(["Marks", data.marks]);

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
          {data.items.map((item, i) => (
            <tr key={i}>
              <td className="center nowrap">{cartons(item)}</td>
              <td>{item.description ?? ""}</td>
              <td className="nowrap">{item.packingDetails ?? ""}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {(summary.length > 0 || weights.length > 0) && (
        <table className="pl-summary">
          <tbody>
            {summary.map(([k, v]) => (
              <tr key={k}>
                <td className="label">{k} :</td>
                <td colSpan={7}>
                  <strong>{v}</strong>
                </td>
              </tr>
            ))}
            {weights.length > 0 && (
              <tr>
                {weights.flatMap(([k, v]) => [
                  <td key={`${k}-l`} className="label">
                    {k} :
                  </td>,
                  <td key={`${k}-v`}>
                    <strong>{v}</strong>
                  </td>,
                ])}
              </tr>
            )}
          </tbody>
        </table>
      )}

      <div className="footer-row">
        <div>{data.date ? docDate(data.date) : ""}</div>
        <div className="signature">
          <div className="sig-line">For {company.name}</div>
        </div>
      </div>
    </PdfDocument>
  );
}
