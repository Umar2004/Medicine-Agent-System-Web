import { randomUUID } from "node:crypto";
import { companyStamps, db } from "@/db";
import { errors, handler, ok } from "@/lib/api";
import { auditLog } from "@/lib/audit";
import { requireAuth } from "@/lib/auth";
import { ACTION_TYPES } from "@/lib/constants";
import { getRequestMeta } from "@/lib/request-meta";
import { stampManageCompany } from "@/lib/stamps";
import { detectImageType, signedUrl, uploadFile } from "@/lib/supabase-storage";

const MAX_BYTES = 1024 * 1024; // 1 MB — same limit as signatures

/**
 * multipart/form-data: file (PNG/JPG), label; `?companyId=` = the company being edited (required). Owner: any
 * company; admin: companies they are assigned to (Phase 9a follow-up 2).
 */
export const POST = handler(async (req) => {
  const user = await requireAuth(req);
  const meta = getRequestMeta(req);
  const companyId = await stampManageCompany(req, user, meta, "upload");

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    throw errors.badRequest("Send the stamp as multipart/form-data");
  }
  const file = form.get("file");
  const label = String(form.get("label") ?? "").trim();
  if (!(file instanceof File)) throw errors.badRequest("Choose an image file");
  if (!label || label.length > 100) throw errors.badRequest("Give the stamp a label (max 100 characters)");
  if (file.size > MAX_BYTES) throw errors.badRequest("Stamp image must be 1 MB or smaller");

  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = detectImageType(bytes);
  if (!type) throw errors.badRequest("Only PNG or JPG images are allowed");

  const path = `stamps/${companyId}/${randomUUID()}.${type === "image/png" ? "png" : "jpg"}`;
  await uploadFile(path, bytes, type);

  const [row] = await db
    .insert(companyStamps)
    .values({ companyId, label, imageUrl: path, uploadedBy: user.id })
    .returning({ id: companyStamps.id, label: companyStamps.label, createdAt: companyStamps.createdAt });

  auditLog({
    user,
    companyId,
    actionType: ACTION_TYPES.STAMP_UPLOADED,
    entityName: "CompanyStamp",
    entityId: row.id,
    newValue: { label },
    meta,
  });
  return ok({ ...row, url: await signedUrl(path) }, { status: 201 });
});
