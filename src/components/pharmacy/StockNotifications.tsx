"use client";

import { useCallback, useEffect, useState } from "react";
import { Bell } from "lucide-react";

interface Notice {
  id: string;
  approvalId: string;
  message: string;
  createdAt: string;
  readAt: string | null;
}

export function StockNotifications({ onSelect, admin = false }: { onSelect: (id: string) => void; admin?: boolean }) {
  const [notices, setNotices] = useState<Notice[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(false);
  const [page, setPage] = useState(1);
  const [hasOlder, setHasOlder] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(`/api/pharmacy/stock-notifications?page=${page}`, { cache: "no-store" });
      if (!response.ok) throw new Error();
      const data = await response.json();
      setNotices(data.notifications);
      setUnread(data.unread);
      setHasOlder(data.hasOlder);
      setError(false);
    } catch {
      setError(true);
    }
  }, [page]);

  useEffect(() => {
    const initial = window.setTimeout(refresh, 0);
    const interval = window.setInterval(refresh, 20_000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
    };
  }, [refresh]);

  return (
    <div className="relative">
      <button type="button" aria-expanded={open} onClick={() => { setOpen(!open); if (!open) void refresh(); }}
        className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700">
        <Bell className="size-4" /> Stock notifications
        {unread > 0 && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-900">{unread} unread</span>}
      </button>
      {open && <section aria-label="Stock notifications" className="absolute right-0 z-30 mt-1 max-h-96 w-[min(24rem,90vw)] overflow-y-auto rounded-xl border bg-white shadow-xl">
        {error && <p role="alert" className="p-3 text-xs text-rose-700">Notifications are unavailable. Try again shortly.</p>}
        {!error && notices.length === 0 && <p className="p-3 text-xs text-slate-500">No stock notifications.</p>}
        {notices.map(notice => <a key={notice.id}
          href={admin ? `/admin?stockApproval=${encodeURIComponent(notice.approvalId)}` : `/pharmacist/inventory?stockApproval=${encodeURIComponent(notice.approvalId)}`}
          onClick={async event => {
            event.preventDefault();
            if (!notice.readAt) {
              try {
                const response = await fetch("/api/pharmacy/stock-notifications", {
                  method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: notice.id }),
                });
                if (response.ok) void refresh();
              } catch {
                setError(true);
              }
            }
            setOpen(false);
            onSelect(notice.approvalId);
          }}
          className={`block border-b p-3 text-xs hover:bg-slate-100 ${notice.readAt ? "text-slate-600" : "bg-amber-50 font-semibold text-slate-900"}`}>
          <span className="block">{notice.message}</span>
          <time dateTime={notice.createdAt} className="mt-1 block text-[11px] text-slate-500">
            {new Date(notice.createdAt).toLocaleString("en-PK", { timeZone: "Asia/Karachi" })}
          </time>
        </a>)}
        {(page > 1 || hasOlder) && <div className="flex justify-between gap-2 p-2 text-xs">
          <button type="button" disabled={page === 1} onClick={() => setPage(page - 1)}
            className="rounded-lg border px-2 py-1 font-bold disabled:opacity-40">Newer</button>
          <button type="button" disabled={!hasOlder} onClick={() => setPage(page + 1)}
            className="rounded-lg border px-2 py-1 font-bold disabled:opacity-40">Older</button>
        </div>}
      </section>}
    </div>
  );
}
