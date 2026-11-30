"use client";

import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import FinalReservationPanel from "./FinalReservationPanel";
import ApplicationDocumentsPanel from "./ApplicationDocumentsPanel";
import VendorNotesPanel from "./VendorNotesPanel";

type ReviewAction = "approve" | "request_changes" | "decline";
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

interface ManagerNote {
  note: string;
  decision: ReviewState;
  at: string | null;
}

interface ApplicationReviewDetail {
  id: string;
  sourceEventId: string | null;
  submittedAt?: string | null;
  updatedSinceReview?: boolean;
  resubmittedSinceReview?: boolean;
  latestManagerNote?: ManagerNote | null;
  reviewState: ReviewState;
  reviewRevision: number;
  hasOpportunity: boolean;
  identitySnapshot: ApplicationReviewIdentitySnapshot | null;
}

interface SavedReview {
  application: { id: string; reviewState: ReviewState };
  reviewEventId: string;
  duplicate: boolean;
  delivery: "delivered" | "queued" | "failed" | "unknown" | "disabled" | "suppressed";
  vendorNotification?: "not_sent" | "sent" | "failed" | "suppressed";
}

interface ReviewNotice {
  duplicate: boolean;
  delivery: "delivered" | "queued" | "failed" | "unknown" | "disabled" | "suppressed";
  vendorNotification?: "not_sent" | "sent" | "failed" | "suppressed";
  reviewState: ReviewState;
}

const REVIEW_DELIVERY_LABEL = {
  delivered: "The matching CRM stage update was delivered.",
  failed: "The decision was saved, but its matching CRM stage update needs attention. It will not retry automatically.",
  queued: "The decision was saved and its matching CRM stage update is queued for recovery.",
};
const CORRECTION_DELIVERY_LABEL = {
  delivered: "The matching Needs Review state was verified for this correction.",
  failed: "The decision was saved, but its Needs Review state could not be verified. Review the matching CRM record before retrying.",
  queued: "The decision was saved. Its Needs Review state is queued for verification.",
};

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const ACTIONS: Array<{ value: ReviewAction; title: string; description: string }> = [
  { value: "approve", title: "Approve", description: "Mark this exact application approved." },
  { value: "request_changes", title: "Request changes", description: "Record corrections; contact the vendor separately." },
  { value: "decline", title: "Decline", description: "Mark this exact application declined." },
];

const STATE_LABEL: Record<ReviewState, string> = {
  unreviewed: "Unreviewed",
  needs_review: "Needs review",
  changes_requested: "Changes requested",
  approved: "Approved",
  declined: "Declined",
  withdrawn: "Withdrawn",
};

function reviewEndpoint(applicationId: string): string {
  return `/api/admin/applications/${encodeURIComponent(applicationId)}/review`;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function isReviewState(value: unknown): value is ReviewState {
  return value === "unreviewed" || value === "needs_review" || value === "changes_requested"
    || value === "approved" || value === "declined" || value === "withdrawn";
}

function isIdentitySnapshot(value: unknown): value is ApplicationReviewIdentitySnapshot {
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

function isApplicationReviewDetail(value: unknown, applicationId: string): value is ApplicationReviewDetail {
  const detail = asRecord(value);
  return detail?.id === applicationId
    && (typeof detail.sourceEventId === "string" || detail.sourceEventId === null)
    && isReviewState(detail.reviewState)
    && Number.isSafeInteger(detail.reviewRevision)
    && typeof detail.hasOpportunity === "boolean"
    && (detail.identitySnapshot === null || isIdentitySnapshot(detail.identitySnapshot));
}

function managerNoteFrom(value: unknown): ManagerNote | null {
  const record = asRecord(value);
  if (!record || typeof record.note !== "string" || !record.note.trim() || !isReviewState(record.decision)) return null;
  return { note: record.note, decision: record.decision, at: typeof record.at === "string" ? record.at : null };
}

const NOTE_DECISION_LABEL: Record<ReviewState, string> = {
  unreviewed: "Manager note",
  needs_review: "Manager note",
  changes_requested: "Your note with the change request",
  approved: "Your note with the approval",
  declined: "Your note with the decline",
  withdrawn: "Manager note",
};

function isSavedReview(value: unknown, applicationId: string): value is SavedReview {
  const saved = asRecord(value);
  const application = asRecord(saved?.application);
  return application?.id === applicationId
    && isReviewState(application.reviewState)
    && typeof saved?.reviewEventId === "string"
    && typeof saved?.duplicate === "boolean"
    && (saved?.delivery === "delivered" || saved?.delivery === "queued" || saved?.delivery === "failed" || saved?.delivery === "unknown" || saved?.delivery === "disabled" || saved?.delivery === "suppressed")
    && (saved.vendorNotification === undefined || saved.vendorNotification === "not_sent"
      || saved.vendorNotification === "sent" || saved.vendorNotification === "failed" || saved.vendorNotification === "suppressed")
    && (application.reviewState !== "changes_requested" || saved.vendorNotification !== undefined);
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function messageFrom(value: unknown, fallback: string): string {
  const data = asRecord(value);
  return typeof data?.error === "string" && data.error.trim() ? data.error : fallback;
}

function requestedDates(snapshot: ApplicationReviewIdentitySnapshot): string {
  if (snapshot.fullSeason) {
    return snapshot.requiresFinalDateConfirmation
      ? `${snapshot.dates[0] ?? "Full season"} — confirm the final market date during final reservation.`
      : snapshot.dates[0] ?? "Full season";
  }
  return snapshot.dates.length ? snapshot.dates.join(", ") : "No vendor dates requested.";
}

/**
 * A reload-safe key is stored only under a SHA-256 fingerprint. It never puts a
 * manager note, application ID, source event, or other application data into
 * browser storage; it keeps an interrupted same-decision retry idempotent.
 */
async function reviewAttemptStorageKey(material: string): Promise<string | null> {
  try {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(material));
    return `fame-application-review:${Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("")}`;
  } catch {
    return null;
  }
}

function submittedLabel(iso: string): string {
  const value = new Date(iso);
  return Number.isFinite(value.valueOf())
    ? new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "America/New_York" }).format(value)
    : "";
}

export default function ApplicationReviewPanel({ applicationId, deadlineEnforced = true }: { applicationId: string; deadlineEnforced?: boolean }) {
  const router = useRouter();
  const attempts = useRef(new Map<string, string>());
  const [application, setApplication] = useState<ApplicationReviewDetail | null>(null);
  const [action, setAction] = useState<ReviewAction>("approve");
  const [silent, setSilent] = useState(false);
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [notice, setNotice] = useState<ReviewNotice | null>(null);
  const [awaitingResubmission, setAwaitingResubmission] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [withdrawNote, setWithdrawNote] = useState("");
  const [withdrawing, setWithdrawing] = useState(false);
  const [withdrawError, setWithdrawError] = useState("");
  const [withdrawNotice, setWithdrawNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    setSaveError("");
    setNotice(null);
    setAwaitingResubmission(false);
    try {
      const response = await fetch(reviewEndpoint(applicationId), {
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
      const payload = await readJson(response);
      if (response.status === 401) {
        // A lost session requires a fresh sign-in. Do not automatically reload
        // or resubmit a manager decision after authentication changes.
        router.replace("/login");
        return;
      }
      const data = asRecord(payload);
      if (!response.ok || !isApplicationReviewDetail(data?.application, applicationId)) {
        setApplication(null);
        setLoadError(messageFrom(payload, "This application review is unavailable."));
        return;
      }
      attempts.current.clear();
      setApplication({ ...data.application, latestManagerNote: managerNoteFrom(data.application.latestManagerNote) });
      setAction("approve");
      setReason("");
    } catch {
      setApplication(null);
      setLoadError("The application review could not be loaded. Check your connection, then reload it manually.");
    } finally {
      setLoading(false);
    }
  }, [applicationId, router]);

  useEffect(() => {
    void load();
  }, [load]);

  const idempotencyKeyFor = useCallback(async (material: string): Promise<string> => {
    const inMemory = attempts.current.get(material);
    if (inMemory) return inMemory;

    let key = crypto.randomUUID();
    const storageKey = await reviewAttemptStorageKey(material);
    if (storageKey) {
      try {
        const prior = sessionStorage.getItem(storageKey);
        if (prior && UUID_V4.test(prior)) key = prior;
        else sessionStorage.setItem(storageKey, key);
      } catch {
        // In-memory retry identity remains available when session storage is blocked.
      }
    }
    attempts.current.set(material, key);
    return key;
  }, []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!application || !application.sourceEventId || !application.identitySnapshot || saving) return;
    // A second change request waits until the vendor answers the first one;
    // approve and decline stay available (they may have answered by phone or email).
    if ((awaitingResubmission || (application.reviewState === "changes_requested" && !application.updatedSinceReview)) && action === "request_changes") return;

    const normalizedReason = reason.trim();
    if ((action !== "approve" || silent) && !normalizedReason) {
      setSaveError("A manager note is required for changes or a decline.");
      return;
    }

    setSaving(true);
    setSaveError("");
    setNotice(null);
    const material = JSON.stringify(silent ? [application.id, application.sourceEventId, action, normalizedReason, "silent"] : [application.id, application.sourceEventId, action, normalizedReason]);
    try {
      const idempotencyKey = await idempotencyKeyFor(material);
      const response = await fetch(reviewEndpoint(application.id), {
        method: silent ? "POST" : "PATCH",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({ action, sourceEventId: application.sourceEventId, reason: normalizedReason, ...(silent && action === "approve" ? { communicationMode: "silent" } : {}) }),
      });
      const payload = await readJson(response);
      if (response.status === 401) {
        // Do not retry a decision after a session expires. The manager must sign
        // in again and deliberately reload the current source event.
        router.replace("/login");
        return;
      }
      if (!response.ok || !isSavedReview(payload, application.id)) {
        const message = messageFrom(payload, "The review could not be saved. You can retry the same decision after resolving this message.");
        if (response.status === 409 && asRecord(payload)?.code === "stale_source") {
          // The vendor re-submitted while this page was open. Refresh to the
          // current submission; the manager decides again on what they now see.
          await load();
          setSaveError(message);
          return;
        }
        // Other 409s (terminal, awaiting re-submission) stay visible until the manager reloads.
        setSaveError(message);
        return;
      }
      const saved = payload;
      // The decision now covers the current submission.
      setApplication(current => current
        ? {
          ...current,
          reviewState: saved.application.reviewState,
          resubmittedSinceReview: false,
          updatedSinceReview: false,
          // Keep the saved note on the page so it does not vanish with the form.
          latestManagerNote: normalizedReason
            ? { note: normalizedReason, decision: saved.application.reviewState, at: new Date().toISOString() }
            : current.latestManagerNote ?? null,
        }
        : current);
      setNotice({
        duplicate: saved.duplicate,
        delivery: saved.delivery,
        vendorNotification: saved.vendorNotification,
        reviewState: saved.application.reviewState,
      });
      setAwaitingResubmission(saved.application.reviewState === "changes_requested");
    } catch {
      // The saved key is retained for an explicit retry of this exact decision.
      setSaveError("The review could not be saved. You can retry the same decision without creating a duplicate.");
    } finally {
      setSaving(false);
    }
  };

  const withdrawApplication = async () => {
    const note = withdrawNote.trim();
    if (!application || withdrawing || !note) return;
    setWithdrawing(true);
    setWithdrawError("");
    setWithdrawNotice("");
    try {
      const response = await fetch(`/api/admin/applications/${encodeURIComponent(application.id)}/withdraw`, {
        method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ note }),
      });
      const payload = asRecord(await readJson(response));
      if (response.status === 401) { router.replace("/login"); return; }
      if (!response.ok) {
        setWithdrawError(typeof payload?.error === "string" ? payload.error : "The application could not be withdrawn.");
        return;
      }
      setApplication(current => current ? { ...current, reviewState: "withdrawn", reviewRevision: current.reviewRevision + 1 } : current);
      setWithdrawOpen(false);
      setWithdrawNote("");
      const bookings = typeof payload?.bookingsWithdrawn === "number" ? payload.bookingsWithdrawn : 0;
      setWithdrawNotice(`${bookings ? `${bookings} unpaid booking${bookings === 1 ? "" : "s"} withdrawn and ` : ""}${payload?.vendorNotification === "sent" ? "the vendor was emailed a confirmation." : "the vendor could not be emailed, so let them know yourself."}`);
    } catch {
      setWithdrawError("The application could not be withdrawn. Reload and try again.");
    } finally {
      setWithdrawing(false);
    }
  };

  // Approved/declined are final for the submission they judged; a newer submission gets a fresh decision.
  const resubmittedAfterDecision = Boolean(application && (application.reviewState === "approved" || application.reviewState === "declined") && application.resubmittedSinceReview);
  const terminal = application?.reviewState === "withdrawn" || ((application?.reviewState === "approved" || application?.reviewState === "declined") && !resubmittedAfterDecision);
  const canWithdraw = Boolean(application && application.reviewState !== "declined" && application.reviewState !== "withdrawn");
  const waitingOnVendor = awaitingResubmission || (application?.reviewState === "changes_requested" && !application.updatedSinceReview);
  // Waiting on the vendor blocks only another change request, never approve or decline.
  const canReview = Boolean(application?.sourceEventId && application.hasOpportunity && application.identitySnapshot && !terminal);
  const requiresReason = action !== "approve" || silent;
  const actionBlocked = waitingOnVendor && action === "request_changes";
  const canSubmit = canReview && !saving && !actionBlocked && (!requiresReason || Boolean(reason.trim()));

  return (
    <main className="min-h-screen bg-parchment/50 pb-16">
      <header className="border-b border-pine/10 bg-cream/90 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-6 py-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-leaf">Market staff</p>
            <h1 className="font-display text-2xl text-pine-deep">Application review</h1>
          </div>
          <a href="/applications" className="rounded-full px-4 py-2 text-sm font-semibold text-pine hover:bg-pine/10">
            Back to applications
          </a>
        </div>
      </header>

      <div className="mx-auto max-w-3xl px-6 py-8">
        <section className="rounded-3xl bg-white p-6 shadow-sm ring-1 ring-pine/10 sm:p-8">
          {loading && <p className="text-sm text-ink/60">Loading the current application review…</p>}

          {!loading && loadError && (
            <div role="alert" className="rounded-2xl bg-clay/10 p-5 text-sm text-clay">
              <p>{loadError}</p>
              <button type="button" onClick={() => void load()} className="mt-3 rounded-full bg-clay px-4 py-2 font-semibold text-white hover:bg-pine">
                Reload review
              </button>
            </div>
          )}

          {!loading && application && (
            <>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h2 className="font-display text-3xl text-pine-deep">Review the applicant details</h2>
                  <p className="mt-2 max-w-xl text-sm leading-relaxed text-ink/65">
                    Review the applicant details below before choosing a decision. Application approval does not reserve a booth.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`rounded-full px-3 py-1 text-xs font-bold ${terminal ? "bg-pine/15 text-pine" : "bg-amber/15 text-clay"}`}>
                    {STATE_LABEL[application.reviewState]}
                  </span>
                  <button
                    type="button"
                    onClick={() => void load()}
                    disabled={saving}
                    className="rounded-full border border-pine/20 px-3 py-1 text-xs font-semibold text-pine hover:bg-pine/10 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    Reload application
                  </button>
                </div>
              </div>

              {application.identitySnapshot && (
                <section className="mt-5 rounded-2xl border border-pine/10 bg-white p-4">
                  <h3 className="font-semibold text-pine-deep">Captured vendor application</h3>
                  <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
                    <div>
                      <dt className="text-xs font-semibold uppercase tracking-wide text-ink/45">Vendor name</dt>
                      <dd className="mt-1 text-pine-deep">{application.identitySnapshot.vendorName}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-semibold uppercase tracking-wide text-ink/45">Business</dt>
                      <dd className="mt-1 text-pine-deep">{application.identitySnapshot.businessName}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-semibold uppercase tracking-wide text-ink/45">Email</dt>
                      <dd className="mt-1 break-words text-pine-deep"><a href={`mailto:${application.identitySnapshot.email}`} className="underline-offset-4 hover:underline">{application.identitySnapshot.email}</a></dd>
                    </div>
                    <div>
                      <dt className="text-xs font-semibold uppercase tracking-wide text-ink/45">Phone</dt>
                      <dd className="mt-1 text-pine-deep">{application.identitySnapshot.phone
                        ? <a href={`tel:${application.identitySnapshot.phone.replace(/[^\d+]/g, "")}`} className="underline-offset-4 hover:underline">{application.identitySnapshot.phone}</a>
                        : <span className="text-ink/50">Not provided</span>}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-semibold uppercase tracking-wide text-ink/45">Applicant type</dt>
                      <dd className="mt-1 text-pine-deep">{application.identitySnapshot.applicantType}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-semibold uppercase tracking-wide text-ink/45">Category</dt>
                      <dd className="mt-1 text-pine-deep">{application.identitySnapshot.category}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-semibold uppercase tracking-wide text-ink/45">Booths requested</dt>
                      <dd className="mt-1 text-pine-deep">{application.identitySnapshot.boothsRequested ?? 1} per market day</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-semibold uppercase tracking-wide text-ink/45">Requested dates</dt>
                      <dd className="mt-1 text-pine-deep">
                        {requestedDates(application.identitySnapshot)}
                      </dd>
                    </div>
                    <div className="sm:col-span-2">
                      <dt className="text-xs font-semibold uppercase tracking-wide text-ink/45">Application details</dt>
                      <dd className="mt-1 whitespace-pre-wrap text-pine-deep">{application.identitySnapshot.details ?? "No additional details were captured."}</dd>
                    </div>
                  </dl>
                </section>
              )}

              <details className="mt-5 rounded-2xl bg-parchment/60 p-4 text-sm text-ink/65">
                <summary className="cursor-pointer font-semibold text-pine-deep">Application reference</summary>
                <dl className="mt-4 grid gap-3 sm:grid-cols-2">
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-wide text-ink/45">Application ID</dt>
                    <dd className="mt-1 break-all font-mono text-xs text-pine-deep">{application.id}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-wide text-ink/45">Review revision</dt>
                    <dd className="mt-1 font-semibold text-pine-deep">{application.reviewRevision}</dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-xs font-semibold uppercase tracking-wide text-ink/45">Latest captured submission</dt>
                    <dd className="mt-1 break-all font-mono text-xs text-pine-deep">{application.sourceEventId ?? "No submission is available."}</dd>
                  </div>
                </dl>
              </details>

              {!application.sourceEventId && (
                <p role="alert" className="mt-5 rounded-2xl bg-clay/10 p-4 text-sm text-clay">
                  No application submission is available yet, so there is nothing to review.
                </p>
              )}
              {!application.identitySnapshot && (
                <p role="alert" className="mt-5 rounded-2xl bg-clay/10 p-4 text-sm text-clay">
                  Some applicant details are missing. Capture a complete application before reviewing it.
                </p>
              )}
              {!application.hasOpportunity && (
                <p role="alert" className="mt-5 rounded-2xl bg-clay/10 p-4 text-sm text-clay">
                  This application is missing the workflow record required to save a decision. Correct it before reviewing.
                </p>
              )}
              {terminal && (
                <p role="status" className="mt-5 rounded-2xl bg-pine/10 p-4 text-sm text-pine">
                  This application is already {STATE_LABEL[application.reviewState].toLowerCase()}. Terminal decisions cannot be changed here.
                </p>
              )}
              {resubmittedAfterDecision && (
                <p role="status" className="mt-5 rounded-2xl bg-amber/15 p-4 text-sm text-clay">
                  The vendor sent in a new application after it was {STATE_LABEL[application.reviewState].toLowerCase()}. Check the details above (dates, booths, category may have changed) and save a decision on this new submission. {application.reviewState === "approved" ? "Until you approve it again, new dates cannot be reserved for them." : ""}
                </p>
              )}
              {application.reviewState === "changes_requested" && application.updatedSinceReview && (
                <p role="status" className="mt-5 rounded-2xl bg-pine/10 p-4 text-sm text-pine">
                  The vendor responded to your change request (an updated application or a new document). Review the details and the Vendor documents section below, then make a new decision.
                </p>
              )}
              {application.reviewState === "changes_requested" && !application.updatedSinceReview && (
                <p role="status" className="mt-5 rounded-2xl bg-amber/15 p-4 text-sm text-clay">
                  Changes were requested and the vendor was emailed your note. Waiting for their updated application. If they answered by phone, text or email and you're satisfied, you can still approve or decline below. Another change request becomes possible once they re-submit or upload a document.
                </p>
              )}

              {application.latestManagerNote && (
                <section aria-label="Latest manager note" className="mt-5 rounded-2xl border border-pine/15 bg-white p-4 text-sm">
                  <p className="text-xs font-semibold uppercase tracking-wide text-ink/45">
                    {NOTE_DECISION_LABEL[application.latestManagerNote.decision]}
                    {application.latestManagerNote.at && submittedLabel(application.latestManagerNote.at) ? ` · ${submittedLabel(application.latestManagerNote.at)}` : ""}
                  </p>
                  <p className="mt-2 whitespace-pre-wrap text-pine-deep">{application.latestManagerNote.note}</p>
                </section>
              )}

              {notice && (
                <div role="status" className="mt-5 rounded-2xl bg-pine-deep p-4 text-sm text-cream">
                  <p className="font-semibold">
                    {notice.duplicate ? "This exact decision was already saved." : `Application marked ${STATE_LABEL[notice.reviewState].toLowerCase()}.`}
                  </p>
                  {notice.delivery !== "disabled" && notice.delivery !== "suppressed" && (
                    <p className="mt-1 text-cream/75">
                      {notice.delivery === "unknown"
                        ? "The decision was saved, but its CRM delivery status could not be checked. Reload before taking further action."
                        : notice.vendorNotification === "not_sent"
                          ? CORRECTION_DELIVERY_LABEL[notice.delivery]
                          : REVIEW_DELIVERY_LABEL[notice.delivery]}
                    </p>
                  )}
                  {notice.vendorNotification === "suppressed" && (
                    <p className="mt-2 font-semibold">Portal-only approval saved. Vendor email and CRM delivery were suppressed; HighLevel was not updated.</p>
                  )}
                  {notice.vendorNotification === "sent" && (
                    <p className="mt-2 font-semibold">The vendor has been emailed about this decision.</p>
                  )}
                  {notice.vendorNotification === "failed" && (
                    <p className="mt-2 font-semibold">The email to the vendor failed. Contact the vendor separately.</p>
                  )}
                  {notice.vendorNotification === "not_sent" && (
                    <p className="mt-2 font-semibold">No email was sent to the vendor (email is not configured). Contact the vendor separately with this decision.</p>
                  )}
                </div>
              )}

              <form onSubmit={submit} className="mt-7 space-y-5">
                <fieldset disabled={!canReview || saving}>
                  <legend className="text-sm font-bold text-pine-deep">Decision</legend>
                  <div className="mt-3 grid gap-3 sm:grid-cols-3">
                    {ACTIONS.map(option => (
                      <button
                        key={option.value}
                        type="button"
                        disabled={waitingOnVendor && option.value === "request_changes"}
                        aria-pressed={action === option.value}
                        onClick={() => {
                          setAction(option.value);
                          setSilent(false);
                          setSaveError("");
                          setNotice(null);
                        }}
                        className={`rounded-2xl border p-4 text-left transition ${
                          action === option.value
                            ? "border-pine bg-pine text-cream shadow-sm"
                            : "border-pine/15 bg-white text-pine hover:border-amber"
                        } disabled:cursor-not-allowed disabled:opacity-50`}
                      >
                        <span className="block font-semibold">{option.title}</span>
                        <span className={`mt-1 block text-xs leading-relaxed ${action === option.value ? "text-cream/75" : "text-ink/55"}`}>
                          {option.description}
                        </span>
                      </button>
                    ))}
                  </div>

                  {action === "approve" && (
                    <label className="mt-5 block text-sm text-pine-deep">
                      <input type="checkbox" checked={silent} onChange={event => { setSilent(event.target.checked); setNotice(null); }} />
                      {" "}Approve without contacting vendor (portal only)
                      <span className="block text-xs">Suppresses vendor email and CRM delivery. HighLevel stays unchanged. A manager reason is required.</span>
                    </label>
                  )}
                  <label className="mt-5 block text-sm font-bold text-pine-deep">
                    Manager note {requiresReason ? <span className="text-clay">(required)</span> : <span className="font-normal text-ink/50">(optional)</span>}
                    <textarea
                      rows={5}
                      maxLength={2000}
                      required={requiresReason}
                      value={reason}
                      onChange={event => {
                        setReason(event.target.value);
                        setSaveError("");
                      }}
                      placeholder={silent ? "Record why this approval must not contact the vendor." : requiresReason ? "Explain what needs to change or why the application is declined." : "Add an optional internal review note."}
                      className="mt-2 w-full rounded-2xl border border-pine/20 bg-white px-4 py-3 font-normal text-ink outline-none transition focus:border-amber focus:ring-2 focus:ring-amber/25"
                    />
                    <span className="mt-1 block text-right text-xs font-normal text-ink/45">{reason.length}/2000</span>
                  </label>
                </fieldset>

                {saveError && <p role="alert" className="rounded-2xl bg-clay/10 p-4 text-sm text-clay">{saveError}</p>}

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-pine/10 pt-5">
                  <p className="max-w-md text-xs leading-relaxed text-ink/50">
                    A saved decision is not automatically retried after the application changes or your session expires.
                  </p>
                  <button
                    type="submit"
                    disabled={!canSubmit}
                    className="rounded-full bg-pine px-6 py-3 text-sm font-semibold text-cream shadow transition enabled:hover:bg-leaf disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {saving ? "Saving review…" : `Save ${ACTIONS.find(option => option.value === action)?.title.toLowerCase() ?? "review"}`}
                  </button>
                </div>
              </form>

              <VendorNotesPanel applicationId={application.id} />

              <ApplicationDocumentsPanel applicationId={application.id} />

              {(canWithdraw || withdrawNotice) && (
                <section aria-labelledby="withdraw-application-title" className="mt-8 border-t border-pine/15 pt-8">
                  <h2 id="withdraw-application-title" className="font-display text-2xl text-pine-deep">Withdraw application</h2>
                  <p className="mt-2 text-sm leading-relaxed text-ink/65">Use this when the vendor tells you they are out for the season. Any unpaid booking is withdrawn, its payment link cancelled and the dates released; the vendor gets a confirmation email. A paid booking blocks this until it is refunded in Square. If they apply again later, they come back onto the list.</p>
                  {withdrawNotice && <p role="status" className="mt-4 rounded-2xl bg-pine/10 p-4 text-sm text-pine">Application withdrawn: {withdrawNotice}</p>}
                  {canWithdraw && !withdrawOpen && (
                    <button type="button" disabled={withdrawing} onClick={() => { setWithdrawOpen(true); setWithdrawNote(""); setWithdrawError(""); }} className="mt-4 rounded-full border border-pine/20 px-4 py-2 text-sm font-semibold text-pine disabled:opacity-45">Withdraw this application</button>
                  )}
                  {canWithdraw && withdrawOpen && (
                    <div className="mt-4">
                      <label className="block text-sm font-semibold text-pine-deep">Why is it being withdrawn? (sent to the vendor)
                        <textarea value={withdrawNote} disabled={withdrawing} maxLength={500} rows={2} onChange={event => setWithdrawNote(event.target.value)} placeholder="Example: You let us know on 9/20 that you can't do the market this season." className="mt-2 w-full rounded-xl border border-pine/20 bg-white px-3 py-3 text-sm font-normal text-ink outline-none focus:border-amber focus:ring-2 focus:ring-amber/25 disabled:opacity-50" />
                      </label>
                      <div className="mt-3 flex flex-wrap gap-3">
                        <button type="button" disabled={withdrawing || !withdrawNote.trim()} onClick={() => void withdrawApplication()} className="rounded-full bg-pine px-5 py-3 text-sm font-semibold text-cream enabled:hover:bg-leaf disabled:cursor-not-allowed disabled:opacity-45">{withdrawing ? "Withdrawing…" : "Confirm withdrawal"}</button>
                        <button type="button" disabled={withdrawing} onClick={() => { setWithdrawOpen(false); setWithdrawNote(""); }} className="rounded-full border border-pine/20 px-4 py-2 text-sm font-semibold text-pine disabled:opacity-45">Keep the application</button>
                      </div>
                    </div>
                  )}
                  {withdrawError && <p role="alert" className="mt-4 rounded-2xl bg-clay/10 p-4 text-sm text-clay">{withdrawError}</p>}
                </section>
              )}

              {application.reviewState === "approved" && application.sourceEventId && application.identitySnapshot && (
                <FinalReservationPanel
                  key={`${application.id}:${application.sourceEventId}`}
                  applicationId={application.id}
                  sourceEventId={application.sourceEventId}
                  snapshot={application.identitySnapshot}
                  deadlineEnforced={deadlineEnforced}
                />
              )}
            </>
          )}
        </section>
      </div>
    </main>
  );
}
