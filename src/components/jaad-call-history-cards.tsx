"use client";

import { useMemo, useState } from "react";

type CallRecord = {
  id: string;
  number: string;
  status: string;
  created_at: string;
  direction?: string | null;
};

function statusLabel(status: string) {
  return status === "Initiated via Twilio" ? "Initiated" : status;
}

function statusColor(status: string) {
  const value = status.toLowerCase();

  if (/unanswered|no.answer|missed/.test(value))
    return "bg-purple-500/10 text-purple-500";

  if (/declined|busy|failed|rejected|cancel/.test(value))
    return "bg-red-500/10 text-red-500";

  if (/^(answered|completed)$/.test(value))
    return "bg-emerald-500/10 text-emerald-500";

  return "bg-blue-500/10 text-blue-500";
}

function normalize(number: string) {
  return number.trim().replace(/[\s().-]/g, "");
}

function dateLabel(value: string) {
  return new Date(value).toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function timeLabel(value: string) {
  return new Date(value).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export default function JaadCallHistoryCards({
  history,
  onRedial,
}: {
  history: CallRecord[];
  onRedial: (number: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string | null>(null);

  const groups = useMemo(() => {
    const map = new Map<string, CallRecord[]>();

    const ordered = [...history].sort(
      (a, b) =>
        new Date(b.created_at).getTime() -
        new Date(a.created_at).getTime()
    );

    for (const call of ordered) {
      const key = normalize(call.number);
      const records = map.get(key) ?? [];
      records.push(call);
      map.set(key, records);
    }

    return Array.from(map.entries()).map(([key, records]) => ({
      key,
      records,
      latest: records[0],
    }));
  }, [history]);

  const visible = groups.filter((group) =>
    group.key.includes(normalize(search))
  );

  const active = groups.find((group) => group.key === selected);
  const days = new Map<string, CallRecord[]>();

  for (const call of active?.records ?? []) {
    const day = dateLabel(call.created_at);
    const records = days.get(day) ?? [];
    records.push(call);
    days.set(day, records);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 items-center gap-3 border-b border-neutral-200 p-3 dark:border-neutral-800">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search phone number..."
          aria-label="Search call history"
          className="min-w-0 flex-1 rounded-lg border border-neutral-300 bg-transparent px-3 py-2 text-xs outline-none focus:border-red-500 dark:border-neutral-700"
        />
        <span className="shrink-0 text-xs text-neutral-500">
          {visible.length} numbers
        </span>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {visible.length === 0 ? (
            <p className="py-12 text-center text-sm text-neutral-500">
              {search ? "No matching numbers" : "No calls yet"}
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {visible.map((group) => (
                <article
                  key={group.key}
                  className="min-w-0 rounded-xl border border-neutral-200 bg-neutral-50 p-3 dark:border-neutral-700 dark:bg-neutral-800/40"
                >
                  <button
                    type="button"
                    onClick={() => setSelected(group.key)}
                    className="flex w-full min-w-0 items-center gap-2 text-left"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-500/10 text-blue-500">
                      &#9742;
                    </span>

                    <span className="min-w-0 flex-1">
                      <span className="block break-all text-sm font-semibold">
                        {group.latest.number}
                      </span>
                      <span className="block text-[11px] text-neutral-500">
                        {group.records.length} recorded calls
                      </span>
                    </span>

                    <span className="text-neutral-500">&rsaquo;</span>
                  </button>

                  <div className="mt-3 text-[11px] text-neutral-500">
                    {dateLabel(group.latest.created_at)}
                    <div>{timeLabel(group.latest.created_at)}</div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onRedial(group.latest.number)}
                      className="rounded-lg border border-red-600 px-3 py-1.5 text-xs font-semibold text-red-500 hover:bg-red-600 hover:text-white"
                    >
                      Redial
                    </button>

                    <span className={`rounded-md px-2 py-1.5 text-[10px] font-semibold ${statusColor(group.latest.status)}`}>
                      {statusLabel(group.latest.status)}
                    </span>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>

        {active && (
          <section
            aria-label="Phone number call history"
            className="absolute inset-y-0 right-0 z-10 flex w-full max-w-md flex-col border-l border-neutral-200 bg-white shadow-xl dark:border-neutral-700 dark:bg-neutral-900"
          >
            <div className="shrink-0 border-b border-neutral-200 p-4 dark:border-neutral-700">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="break-all text-base font-semibold">
                    {active.latest.number}
                  </h3>
                  <p className="mt-1 text-xs text-neutral-500">
                    {active.records.length} recorded calls
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  className="rounded-lg border border-neutral-300 px-3 py-1.5 text-xs dark:border-neutral-700"
                >
                  Close
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  onRedial(active.latest.number);
                  setSelected(null);
                }}
                className="mt-3 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white"
              >
                Redial
              </button>

              <h4 className="mt-4 border-b-2 border-red-600 pb-2 text-sm font-semibold">
                Call history
              </h4>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
              {Array.from(days.entries()).map(([day, records]) => (
                <div key={day}>
                  <div className="flex items-center justify-between rounded-lg bg-neutral-100 px-3 py-2 text-xs font-semibold dark:bg-neutral-800">
                    <span>{day}</span>
                    <span>{records.length} calls</span>
                  </div>

                  {records.map((call) => (
                    <div
                      key={call.id}
                      className="flex items-center justify-between gap-2 border-b border-neutral-100 px-2 py-3 dark:border-neutral-800"
                    >
                      <div>
                        <p className="text-xs font-medium">
                          {timeLabel(call.created_at)}
                        </p>
                        <p className="mt-1 text-[11px] text-neutral-500">
                          {call.direction || "Call record"}
                        </p>
                      </div>

                      <span className={`rounded-md px-2 py-1 text-[10px] font-semibold ${statusColor(call.status)}`}>
                        {statusLabel(call.status)}
                      </span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}