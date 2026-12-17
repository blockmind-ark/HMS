"use client";

import { useEffect, useState } from "react";
import { displayIntakeValue, intakeFieldLabels, type IntakeSnapshot } from "@/lib/pharmacy/intake-fields";
import type { StockIntakeHistory } from "@/lib/pharmacy/intake-history";

const PK_TIME = { timeZone: "Asia/Karachi" } as const;
const dateTime = (value: Date) => new Date(value).toLocaleString("en-PK", PK_TIME);

export function useStockRequest(id: string) {
  const [request, setRequest] = useState<StockIntakeHistory | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/pharmacy/stock-requests/${encodeURIComponent(id)}`, { signal: controller.signal })
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Stock request unavailable.");
        setRequest(data.request);
      })
      .catch(error => { if (!controller.signal.aborted) setError(error.message || "Stock request unavailable."); });
    return () => controller.abort();
  }, [id]);
  return { request, setRequest, error };
}

function FieldGrid({ entries }: { entries: [string, unknown][] }) {
  return <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
    {entries.map(([label, value]) => <div key={label} className="break-words rounded-lg bg-slate-50 p-2">
      <dt className="text-slate-600">{label}</dt><dd className="font-bold text-slate-900">{value == null || value === "" ? "—" : String(value)}</dd>
    </div>)}
  </dl>;
}

function snapshotFields(details: IntakeSnapshot): [string, unknown][] {
  return Object.entries(intakeFieldLabels).map(([field, label]) =>
    [label, displayIntakeValue(field, details[field as keyof IntakeSnapshot])]);
}

export function StockRequestDetails({ request }: { request: StockIntakeHistory }) {
  const receipt = request.receiving as { confirmedQuantity?: number } | null;
  return <div className="space-y-4">
    <FieldGrid entries={[
      ["Status", request.status], ["Submitted by", request.requestedBy?.name], ["Submitted", dateTime(request.createdAt)],
      ["Catalog item", request.details.isNew === true ? "New when submitted" : request.details.isNew === false ? "Existing" : "Historical"],
      ["Currently available", request.currentStock], ["Originally requested quantity", request.original.quantity], ["Revision", request.revision],
      ["Resubmissions", request.resubmissionCount], ["Reference", request.id], ["Source", request.details.source?.replaceAll("_", " ")],
      ...(request.decidedAt ? [
        ["Decided by", request.decidedBy?.name], ["Decision time", dateTime(request.decidedAt)],
        ["Confirmed receiving quantity", receipt?.confirmedQuantity],
      ] as [string, unknown][] : []),
      ...snapshotFields(request.details),
    ]} />
    {request.comment && <p className="rounded-lg bg-rose-50 p-3 text-rose-900">
      <strong>{request.status === "REJECTED" ? "Rejection reason" : "Decision note"}</strong><br />{request.comment}
    </p>}
    {request.successor && <p className="rounded-lg bg-slate-100 p-3">Resubmitted as {request.successor.id} · {request.successor.status}</p>}
    <details className="rounded-lg border p-3">
      <summary className="cursor-pointer font-bold">Original submission</summary>
      <div className="mt-3"><FieldGrid entries={snapshotFields(request.original)} /></div>
    </details>
    <section aria-label="Revision history" className="space-y-2 rounded-lg border p-3">
      <h3 className="font-bold">Revision history</h3>
      {request.revisions.length === 0 && request.previousRequests.length === 0 && <p className="text-slate-500">No revisions recorded.</p>}
      {request.revisions.map(revision => {
        const before = revision.before as IntakeSnapshot | null;
        const after = revision.after as IntakeSnapshot;
        const changes = before ? Object.entries(intakeFieldLabels).filter(([field]) =>
          displayIntakeValue(field, before[field as keyof IntakeSnapshot]) !== displayIntakeValue(field, after[field as keyof IntakeSnapshot])) : [];
        const action = revision.action === "ADMIN_EDIT" ? "Admin correction" : revision.action === "PHARMACIST_EDIT" ? "Pharmacist edit"
          : revision.action === "RESUBMITTED" ? "Resubmitted" : "Submitted";
        return <details key={revision.revision} className="rounded-lg bg-slate-50 p-2">
          <summary className="cursor-pointer font-semibold">{action} · Revision {revision.revision} · {revision.actor.name} · {dateTime(revision.createdAt)}</summary>
          {revision.reason && <p className="mt-2"><strong>Adjustment reason</strong> {revision.reason}</p>}
          {changes.length > 0 && <ul className="mt-2 space-y-1">
            {changes.map(([field, label]) => <li key={field}>
              <strong>{label}</strong> {displayIntakeValue(field, before?.[field as keyof IntakeSnapshot])} → {displayIntakeValue(field, after[field as keyof IntakeSnapshot])}
            </li>)}
          </ul>}
          {!before && <div className="mt-2"><FieldGrid entries={snapshotFields(after)} /></div>}
        </details>;
      })}
      {request.previousRequests.map(previous => <details key={previous.id} className="rounded-lg bg-rose-50 p-2 text-rose-900">
        <summary className="cursor-pointer font-semibold">Previous {previous.status.toLowerCase()} request · {previous.id}</summary>
        <p className="mt-2">{previous.comment} · {previous.decidedBy?.name} {previous.decidedAt && dateTime(previous.decidedAt)}</p>
        <div className="mt-2"><FieldGrid entries={snapshotFields(previous.details)} /></div>
      </details>)}
    </section>
  </div>;
}
