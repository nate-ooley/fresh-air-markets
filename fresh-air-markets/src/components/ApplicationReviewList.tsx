"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { SORT_LABEL, type ApplicationSort } from "@/lib/application-list-view";

type ReviewState = "unreviewed" | "needs_review" | "changes_requested" | "approved" | "declined" | "withdrawn";

interface ApplicationReviewIdentitySnapshot {
  vendorName: string;
  businessName: string;
  email: string;
  phone?: string;
  applicantType: string;
  dates: string[];
  fullSeason: boolean;
  requiresFinalDateConfirmation: boolean;
  category: string;
  details: string | null;
  boothsRequested?: number;
}

interface ApplicationReviewListItem {
  id: string;
  sourceEventId: string | null;
  reviewState: ReviewState;
  submittedAt?: string | null;
  updatedSinceReview?: boolean;
  resubmittedSinceReview?: boolean;
  reviewRevision: number;
  hasOpportunity: boolean;
  identitySnapshot: ApplicationReviewIdentitySnapshot | null;
  lookupName?: { businessName: string; vendorName: string };
}

interface ApplicationResults {
  applications: ApplicationReviewListItem[];
  counts: Record<string, number>;
  total: number;
  marketTotal: number;
  page: number;
  pageSize: number;
}

const STATE_LABEL: Record<ReviewState, string> = {
  unreviewed: "Unreviewed",
  needs_review: "Needs review",
  changes_requested: "Changes requested",
  approved: "Approved",
  declined: "Declined",
  withdrawn: "Withdrawn",
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function isState(value: unknown): value is ReviewState {
  return value === "unreviewed" || value === "needs_review" || value === "changes_requested"
    || value === "approved" || value === "declined" || value === "withdrawn";
}

function isSnapshot(value: unknown): value is ApplicationReviewIdentitySnapshot {
  const snapshot = asRecord(value);
  return typeof snapshot?.vendorName === "string" && typeof snapshot.businessName === "string"
    && typeof snapshot.email === "string" && typeof snapshot.applicantType === "string"
    && typeof snapshot.category === "string" && typeof snapshot.fullSeason === "boolean"
    && typeof snapshot.requiresFinalDateConfirmation === "boolean"
    && Array.isArray(snapshot.dates) && snapshot.dates.every(date => typeof date === "string")
    && (typeof snapshot.details === "string" || snapshot.details === null)
    && (snapshot.boothsRequested === undefined || Number.isSafeInteger(snapshot.boothsRequested))
    && (snapshot.phone === undefined || typeof snapshot.phone === "string");
}

function isItem(value: unknown): value is ApplicationReviewListItem {
  const item = asRecord(value);
  return typeof item?.id === "string" && (typeof item.sourceEventId === "string" || item.sourceEventId === null)
    && isState(item.reviewState) && Number.isSafeInteger(item.reviewRevision)
    && typeof item.hasOpportunity === "boolean"
    && (item.identitySnapshot === null || isSnapshot(item.identitySnapshot))
    && (item.lookupName === undefined || (typeof asRecord(item.lookupName)?.businessName === "string"
      && typeof asRecord(item.lookupName)?.vendorName === "string"));
}

function messageFrom(value: unknown, fallback: string): string {
  const body = asRecord(value);
  return typeof body?.error === "string" && body.error.trim() ? body.error : fallback;
}

function requestedDates(snapshot: ApplicationReviewIdentitySnapshot): string {
  if (snapshot.fullSeason) {
    return snapshot.requiresFinalDateConfirmation
      ? `${snapshot.dates[0] ?? "Full season"} — final date confirmation required`
      : snapshot.dates[0] ?? "Full season";
  }
  return snapshot.dates.length ? snapshot.dates.join(", ") : "No vendor dates requested";
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export default function ApplicationReviewList() {
  const router = useRouter();
  const [results, setResults] = useState<ApplicationResults | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [sort, setSort] = useState<ApplicationSort>("newest");
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const shown = results?.applications ?? [];
  const pageCount = results ? Math.max(1, Math.ceil(results.total / results.pageSize)) : 1;

  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const params = new URLSearchParams({ q: query, status, sort, page: String(page) });
      const response = await fetch(`/api/admin/applications?${params}`, {
        headers: { Accept: "application/json" }, cache: "no-store", signal,
      });
      const payload = await readJson(response);
      if (signal.aborted) return;
      if (response.status === 401) {
        router.replace("/login");
        return;
      }
      const body = asRecord(payload);
      if (!response.ok || !Array.isArray(body?.applications) || !body.applications.every(isItem)
        || !asRecord(body.counts) || !Number.isSafeInteger(body.total) || !Number.isSafeInteger(body.marketTotal)
        || !Number.isSafeInteger(body.page) || !Number.isSafeInteger(body.pageSize)) {
        setResults(null);
        setError(messageFrom(payload, "Application reviews could not be loaded."));
        return;
      }
      setResults(body as unknown as ApplicationResults);
    } catch {
      if (signal.aborted) return;
      setResults(null);
      setError("Application reviews could not be loaded. Check your connection, then reload manually.");
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [router, page, query, sort, status]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const timer = setTimeout(() => void load(controller.signal), 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [load, retry]);

  const clearSearch = () => { setQuery(""); setStatus("all"); setPage(1); };

  const signOut = async () => {
    try {
      const response = await fetch("/api/auth/login", { method: "DELETE" });
      if (!response.ok) throw new Error("Sign out failed");
      router.replace("/login");
      router.refresh();
    } catch { setError("Sign out failed. Please try again."); }
  };

  return (
    <main className="min-h-screen bg-parchment/50 pb-16">
      <header className="border-b border-pine/10 bg-cream/90 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-6 py-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-leaf">Market staff</p>
            <h1 className="font-display text-2xl text-pine-deep">Applications</h1>
          </div>
          <nav className="flex items-center gap-3 text-sm font-semibold text-pine">
            <a href="/roster" className="rounded-full px-3 py-2 hover:bg-pine/10">Roster</a>
            <a href="/messages" className="rounded-full px-3 py-2 hover:bg-pine/10">Messages</a>
            <a href="/staff" className="rounded-full px-3 py-2 hover:bg-pine/10">Staff</a>
            <button type="button" onClick={() => void signOut()} className="rounded-full px-4 py-2 hover:bg-pine/10">Sign out</button>
          </nav>
        </div>
      </header>

      <div className="mx-auto max-w-5xl px-6 py-8">
        <section className="rounded-3xl bg-white p-6 shadow-sm ring-1 ring-pine/10 sm:p-8">
          <p className="max-w-2xl text-sm leading-relaxed text-ink/65">
            Review each applicant’s submitted details before choosing a decision. Application approval does not reserve a booth.
          </p>

          {loading && <p className="mt-6 text-sm text-ink/60">Loading current applications…</p>}

          {!loading && error && (
            <div role="alert" className="mt-6 rounded-2xl bg-clay/10 p-5 text-sm text-clay">
              <p>{error}</p>
              <button type="button" onClick={() => setRetry(value => value + 1)} className="mt-3 rounded-full bg-clay px-4 py-2 font-semibold text-white hover:bg-pine">Reload applications</button>
            </div>
          )}

          {!loading && results?.marketTotal === 0 && (
            <p className="mt-6 rounded-2xl bg-parchment/60 p-5 text-sm text-ink/65">No applications have been captured for this market yet.</p>
          )}

          {(results?.marketTotal ?? 0) > 0 && (
            <div className="mt-6 grid gap-3 rounded-2xl border border-pine/10 bg-parchment/30 p-4 sm:grid-cols-[1fr_auto_auto] sm:items-end">
              <label className="text-xs font-semibold uppercase tracking-wide text-ink/55">Search
                <input type="search" value={query} maxLength={160} onChange={event => { setQuery(event.target.value); setPage(1); }} placeholder="Business, contact, email, phone or category"
                  className="mt-1 block w-full rounded-full border border-pine/20 bg-white px-4 py-2 text-sm normal-case tracking-normal text-ink outline-none focus:border-amber focus:ring-2 focus:ring-amber/25" />
              </label>
              <label className="text-xs font-semibold uppercase tracking-wide text-ink/55">Status
                <select value={status} onChange={event => { setStatus(event.target.value); setPage(1); }} className="mt-1 block w-full rounded-full border border-pine/20 bg-white px-4 py-2 text-sm normal-case tracking-normal text-ink">
                  <option value="all">All ({results?.marketTotal ?? 0})</option>
                  {(Object.keys(STATE_LABEL) as ReviewState[]).map(state => <option key={state} value={state}>{STATE_LABEL[state]} ({results?.counts[state] ?? 0})</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold uppercase tracking-wide text-ink/55">Sort
                <select value={sort} onChange={event => { setSort(event.target.value as ApplicationSort); setPage(1); }} className="mt-1 block w-full rounded-full border border-pine/20 bg-white px-4 py-2 text-sm normal-case tracking-normal text-ink">
                  {(Object.keys(SORT_LABEL) as ApplicationSort[]).map(option => <option key={option} value={option}>{SORT_LABEL[option]}</option>)}
                </select>
              </label>
              <p role="status" className="text-xs text-ink/55 sm:col-span-3">{loading ? "Searching…" : `Showing ${shown.length} of ${results?.total ?? 0} matching applications`}</p>
            </div>
          )}

          {!loading && (results?.marketTotal ?? 0) > 0 && shown.length === 0 && (
            <div className="mt-4 rounded-2xl bg-parchment/60 p-5 text-sm text-ink/65">
              No applications match.{" "}
              <button type="button" onClick={clearSearch} className="font-semibold text-pine underline underline-offset-4">Clear search</button>
            </div>
          )}

          {!loading && shown.length > 0 && (
            <ul className="mt-4 grid gap-4">
              {shown.map(application => {
                const snapshot = application.identitySnapshot;
                const reviewable = Boolean(snapshot && application.sourceEventId && application.hasOpportunity);
                return (
                  <li key={application.id} className="rounded-2xl border border-pine/10 bg-parchment/30 p-5">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <h2 className="font-display text-xl text-pine-deep">{(snapshot?.businessName || application.lookupName?.businessName) || "Incomplete applicant details"}</h2>
                        {snapshot && <p className="mt-1 text-sm text-ink/65">{snapshot.vendorName} · {snapshot.email}{snapshot.phone ? <> · <a href={`tel:${snapshot.phone.replace(/[^\d+]/g, "")}`} className="underline-offset-4 hover:underline">{snapshot.phone}</a></> : ""}</p>}
                        {!snapshot && application.lookupName?.vendorName && <p className="mt-1 text-sm text-ink/65">{application.lookupName.vendorName}</p>}
                      </div>
                      <span className="flex flex-wrap items-center gap-2">
                        {((application.reviewState === "changes_requested" && application.updatedSinceReview)
                          || ((application.reviewState === "approved" || application.reviewState === "declined") && application.resubmittedSinceReview)) && (
                          <span className="rounded-full bg-pine px-3 py-1 text-xs font-bold text-cream">Updated · needs review</span>
                        )}
                        <span className="rounded-full bg-amber/15 px-3 py-1 text-xs font-bold text-clay">{STATE_LABEL[application.reviewState]}</span>
                      </span>
                    </div>

                    {snapshot ? (
                      <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-3">
                        <div><dt className="text-xs font-semibold uppercase tracking-wide text-ink/45">Applicant type</dt><dd className="mt-1 text-pine-deep">{snapshot.applicantType}</dd></div>
                        <div><dt className="text-xs font-semibold uppercase tracking-wide text-ink/45">Category</dt><dd className="mt-1 text-pine-deep">{snapshot.category}</dd></div>
                        <div><dt className="text-xs font-semibold uppercase tracking-wide text-ink/45">Booths requested</dt><dd className="mt-1 text-pine-deep">{snapshot.boothsRequested ?? 1} per market day</dd></div>
                        <div><dt className="text-xs font-semibold uppercase tracking-wide text-ink/45">Requested dates</dt><dd className="mt-1 text-pine-deep">{requestedDates(snapshot)}</dd></div>
                      </dl>
                    ) : (
                      <p role="alert" className="mt-4 rounded-xl bg-clay/10 p-3 text-sm text-clay">Some applicant details are missing, so review remains unavailable until a complete application is captured.</p>
                    )}

                    <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-pine/10 pt-4">
                      <span className="text-xs text-ink/45">{application.reviewRevision ? `Reviewed ${application.reviewRevision} time${application.reviewRevision === 1 ? "" : "s"}` : "Not yet reviewed"}</span>
                      {reviewable ? (
                        <a href={`/applications/${encodeURIComponent(application.id)}`} className="rounded-full bg-pine px-4 py-2 text-sm font-semibold text-cream hover:bg-leaf">Review application</a>
                      ) : (
                        <span className="rounded-full bg-ink/10 px-4 py-2 text-sm font-semibold text-ink/50">Review unavailable</span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {!loading && results && pageCount > 1 && (
            <nav aria-label="Application pages" className="mt-6 flex items-center justify-between gap-3 text-sm text-pine">
              <button type="button" disabled={results.page <= 1} onClick={() => setPage(results.page - 1)}
                className="rounded-full border border-pine/20 px-4 py-2 disabled:opacity-40">Previous</button>
              <span>Page {results.page} of {pageCount}</span>
              <button type="button" disabled={results.page >= pageCount} onClick={() => setPage(results.page + 1)}
                className="rounded-full border border-pine/20 px-4 py-2 disabled:opacity-40">Next</button>
            </nav>
          )}
        </section>
      </div>
    </main>
  );
}

