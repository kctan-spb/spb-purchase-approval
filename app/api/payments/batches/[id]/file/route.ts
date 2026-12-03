import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db/client";
import { getCurrentUser } from "@/lib/auth";
import { listingCsv, listingFileName, type BatchLine } from "@/lib/bank-listing";
import { listingXlsx } from "@/lib/bank-listing-xlsx";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const text = (body: string, status: number) =>
  new NextResponse(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

// Finance/admin only. get_payment_batch(..., p_log_download := true) records the download in the audit trail
// before returning the full account numbers. Nothing here logs or echoes account numbers.
export async function GET(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return text("Unauthorized", 401);
  if (!user.isFinance) return text("Only Finance and admin users can download payment listings.", 403);

  const { id } = await ctx.params;
  if (!UUID.test(id)) return text("Listing not found.", 404);
  const format = request.nextUrl.searchParams.get("format");
  if (format !== "xlsx" && format !== "csv") return text("Choose format=xlsx or format=csv.", 400);

  const db = await getDb();
  const { data, error } = await db.rpc("get_payment_batch", { p_batch: id, p_log_download: true });
  if (error) {
    if (error.message.includes("forbidden")) return text("Only Finance and admin users can download payment listings.", 403);
    if (error.message.includes("not_found")) return text("Listing not found.", 404);
    return text("The download could not be recorded or prepared, so no file was produced. Please try again.", 500);
  }
  const rows = (data ?? []) as (BatchLine & { batch_no: string; batch_status: string })[];
  if (rows.length === 0) return text("Listing not found.", 404);
  if (rows[0].batch_status === "void") return text("This listing was voided and cannot be downloaded.", 409);

  const batchNo = rows[0].batch_no;
  const currency = rows[0].currency;
  const lines: BatchLine[] = rows.map((r) => ({ ...r, amount: Number(r.amount) }));

  try {
    const headers = {
      "Content-Disposition": `attachment; filename="${listingFileName(batchNo, currency, format)}"`,
      "Cache-Control": "no-store",
    };
    if (format === "csv") {
      return new NextResponse(listingCsv(lines), {
        headers: { ...headers, "Content-Type": "text/csv; charset=utf-8" },
      });
    }
    const buf = await listingXlsx(batchNo, lines);
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        ...headers,
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Length": String(buf.length),
      },
    });
  } catch {
    return text("The file could not be built. Please try again.", 500);
  }
}
