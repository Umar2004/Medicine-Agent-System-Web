import { and, desc, eq } from "drizzle-orm";
import { companyStamps, db } from "@/db";
import { handler, ok } from "@/lib/api";
import { requireAuth } from "@/lib/auth";
import { requireCompany } from "@/lib/company-context";
import { signedUrl } from "@/lib/supabase-storage";

/** The selected company's stamps (Phase 9a). Any user of the company may pick one; deleted ones are hidden. */
export const GET = handler(async (req) => {
  const user = await requireAuth(req);
  const companyId = await requireCompany(req, user);
  const rows = await db
    .select({ id: companyStamps.id, label: companyStamps.label, imageUrl: companyStamps.imageUrl, createdAt: companyStamps.createdAt })
    .from(companyStamps)
    .where(and(eq(companyStamps.companyId, companyId), eq(companyStamps.isDeleted, false)))
    .orderBy(desc(companyStamps.createdAt));

  const withUrls = await Promise.all(
    rows.map(async ({ imageUrl, ...r }) => ({ ...r, url: await signedUrl(imageUrl).catch(() => null) })),
  );
  return ok(withUrls);
});
