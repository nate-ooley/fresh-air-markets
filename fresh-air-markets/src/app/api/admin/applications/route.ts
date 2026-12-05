import { NextRequest, NextResponse } from "next/server";
import { getSessionAccountId } from "@/lib/auth";
import { searchApplicationReviews } from "@/lib/application-review-pg";
import { SORT_LABEL, type ApplicationSort } from "@/lib/application-list-view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const statuses = new Set(["all", "unreviewed", "needs_review", "changes_requested", "approved", "declined", "withdrawn"]);

/** Apply filters across the authenticated market before returning any page. */
export async function GET(request: NextRequest) {
  const marketId = await getSessionAccountId();
  if (!marketId) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers });
  const params = request.nextUrl.searchParams;
  const query = (params.get("q") ?? "").trim().slice(0, 160);
  const status = params.get("status") ?? "all";
  const sort = params.get("sort") ?? "newest";
  const requestedPage = Number(params.get("page") ?? "1");
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  if (!statuses.has(status) || !Object.hasOwn(SORT_LABEL, sort)) {
    return NextResponse.json({ error: "Invalid application filter." }, { status: 400, headers });
  }
  try {
    return NextResponse.json(await searchApplicationReviews(marketId, {
      query, status, sort: sort as ApplicationSort, page, pageSize: 50,
    }), { headers });
  } catch {
    return NextResponse.json({ error: "Application reviews are unavailable." }, { status: 503, headers });
  }
}
