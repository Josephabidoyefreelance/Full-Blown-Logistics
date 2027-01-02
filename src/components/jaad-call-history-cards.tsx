"use client";
import { showNotice } from '@/lib/jaad-dialog';


import { useMemo, useState } from "react";

type CallRecord = {
  id: string;
  number: string;
  status: string;
  created_at: string;
  direction?: string | null;
  name?: string | null;
  customer_name?: string | null;
};

type Props = {
  history: CallRecord[];
  onRedial: (number: string) => void;
};

function normalize(number: string) {
  return number.trim().replace(/[\s().-]/g, "");
}

function contactName(call: CallRecord) {
  return call.customer_name?.trim() || call.name?.trim() || "";
}

function statusLabel(status: string) {
  return status === "Initiated via Twilio" ? "Initiated" : status;
}

function statusStyle(status: string) {
  const value = status.toLowerCase();

  if (/unanswered|no.answer/.test(value))
    return {
      text: "text-violet-500",
      badge: "bg-violet-500/15 text-violet-500",
      icon: "↗",
    };

  if (/missed|declined|busy|rejected|failed|cancel/.test(value))
    return {
      text: "text-red-500",
      badge: "bg-red-500/15 text-red-500",
      icon: "↘",
    };

  if (/^(answered|completed)$/.test(value))
    return {
      text: "text-emerald-500",
      badge: "bg-emerald-500/15 text-emerald-500",
      icon: "✓",
    };

  return {
    text: "text-blue-500",
    badge: "bg-blue-500/15 text-blue-500",
    icon: "↗",
  };
}

function dateLabel(value: string) {
  return new Date(value).toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function timeLabel(value: string) {
  return new Date(value).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function PhoneIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M22 16.9v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 3.1 5.2 2 2 0 0 1 5.1 3h3a2 2 0 0 1 2 1.7l.5 3a2 2 0 0 1-.6 2l-1.3 1.3a16 16 0 0 0 4.3 4.3l1.3-1.3a2 2 0 0 1 2-.6l3 .5a2 2 0 0 1 1.7 2z" />
    </svg>
  );
}

function Avatar({ call, large = false }: {
  call: CallRecord;
  large?: boolean;
}) {
  const name = contactName(call);
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();

  const colors = [
    "bg-blue-600",
    "bg-violet-600",
    "bg-cyan-600",
    "bg-indigo-600",
    "bg-orange-600",
    "bg-teal-600",
  ];

  const hash = Array.from(call.number).reduce(
    (sum, char) => sum + char.charCodeAt(0),
    0
  );

  return (
    <span className={`flex shrink-0 items-center justify-center rounded-full font-bold text-white ${colors[hash % colors.length]} ${large ? "h-12 w-12 text-base" : "h-10 w-10 text-sm"}`}>
      {initials || <PhoneIcon size={large ? 22 : 18} />}
    </span>
  );
}

function printCallHistory(number: string, records: CallRecord[]) {
  const existing = document.getElementById("jaad-call-print-modal");
  if (existing) return;

  const previousFocus = document.activeElement as HTMLElement | null;

  const dialog = document.createElement("dialog");
  dialog.id = "jaad-call-print-modal";
  dialog.setAttribute("aria-label", "Call history report preview");

  Object.assign(dialog.style, {
    width: "min(920px, 94vw)",
    maxWidth: "94vw",
    height: "min(850px, 90vh)",
    maxHeight: "90vh",
    margin: "auto",
    padding: "0",
    border: "1px solid #64748b",
    borderRadius: "14px",
    overflow: "hidden",
    boxShadow: "0 24px 80px rgba(0,0,0,.45)",
  });

  const modalStyle = document.createElement("style");
  modalStyle.textContent = `
    #jaad-call-print-modal::backdrop {
      background: rgba(0,0,0,.72);
      backdrop-filter: blur(3px);
    }
  `;
  dialog.appendChild(modalStyle);

  const dark = document.documentElement.classList.contains("dark")
    || document.body.classList.contains("dark")
    || document.documentElement.getAttribute("data-theme") === "dark";

  const shell = document.createElement("div");

  Object.assign(shell.style, {
    display: "flex",
    flexDirection: "column",
    height: "100%",
    background: dark ? "#111827" : "#f1f5f9",
    color: dark ? "#f8fafc" : "#111827",
  });

  const toolbar = document.createElement("div");

  Object.assign(toolbar.style, {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: "12px",
    padding: "16px 20px",
    borderBottom: dark
      ? "1px solid #334155"
      : "1px solid #cbd5e1",
  });

  const heading = document.createElement("div");
  heading.textContent = "Call History Report";

  Object.assign(heading.style, {
    fontSize: "16px",
    fontWeight: "700",
  });

  const actions = document.createElement("div");

  Object.assign(actions.style, {
    display: "flex",
    alignItems: "center",
    gap: "10px",
  });

  function toolbarButton(label: string, primary: boolean) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;

    Object.assign(button.style, {
      padding: "9px 14px",
      borderRadius: "7px",
      border: primary
        ? "1px solid #dc2626"
        : "1px solid #64748b",
      background: primary ? "#dc2626" : "transparent",
      color: primary ? "#ffffff" : "inherit",
      fontSize: "12px",
      fontWeight: "600",
      cursor: "pointer",
    });

    return button;
  }

  const printAction = toolbarButton("Print / Save as PDF", true);
  const closeAction = toolbarButton("Close", false);

  printAction.disabled = true;

  actions.append(printAction, closeAction);
  toolbar.append(heading, actions);

  const frame = document.createElement("iframe");
  frame.title = "Printable call history document";

  Object.assign(frame.style, {
    display: "block",
    width: "100%",
    flex: "1",
    minHeight: "0",
    border: "0",
    background: "#e2e8f0",
  });

  shell.append(toolbar, frame);
  dialog.appendChild(shell);
  document.body.appendChild(dialog);

  dialog.addEventListener("close", () => {
    dialog.remove();
    previousFocus?.focus();
  }, { once: true });

  closeAction.addEventListener("click", () => dialog.close());

  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });

  dialog.showModal();

  const preview = frame.contentWindow;
  const frameDocument = frame.contentDocument;

  if (!preview || !frameDocument) {
    dialog.close();
    showNotice("Unable to open the report preview.");
    return;
  }

  const doc: Document = frameDocument;

  printAction.addEventListener("click", () => {
    preview.focus();
    preview.print();
  });
  doc.title = `Call history - ${number}`;

  const style = doc.createElement("style");

  style.textContent = `
    @page {
      size: A4 portrait;
      margin: 14mm;
    }

    * {
      box-sizing: border-box;
    }

    html {
      background: #e2e8f0;
    }

    body {
      width: calc(100% - 32px);
      max-width: 210mm;
      min-height: 270mm;
      margin: 16px auto;
      padding: 14mm;
      background: #ffffff;
      color: #111827;
      font-family: Arial, sans-serif;
      font-size: 11px;
      line-height: 1.5;
      box-shadow: 0 3px 16px rgba(0,0,0,.10);
    }

    h1 {
      font-size: 22px;
      line-height: 1.3;
      margin: 0 0 14px;
      padding-bottom: 12px;
      border-bottom: 2px solid #dc2626;
    }

    .meta {
      color: #475569;
      margin: 4px 0;
      font-size: 11px;
    }

    .summary {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 10px;
      margin: 20px 0;
    }

    .metric {
      border: 1px solid #d1d5db;
      border-radius: 6px;
      background: #f8fafc;
      padding: 12px;
    }

    .metric strong {
      display: block;
      font-size: 23px;
      line-height: 1.2;
      margin-bottom: 5px;
    }

    .metric span {
      font-size: 10px;
      color: #475569;
    }

    table {
      width: 100%;
      table-layout: fixed;
      border-collapse: collapse;
      margin: 18px 0 0;
      font-size: 10.5px;
    }

    th, td {
      padding: 9px 8px;
      border-bottom: 1px solid #dbe2ea;
      text-align: left;
      vertical-align: middle;
      overflow-wrap: anywhere;
    }

    th {
      background: #e2e8f0;
      color: #111827;
      font-weight: 700;
    }

    th:nth-child(1) { width: 7%; }
    th:nth-child(2) { width: 26%; }
    th:nth-child(3) { width: 20%; }
    th:nth-child(4) { width: 20%; }
    th:nth-child(5) { width: 27%; }

    th:first-child,
    tr:not(.day) td:first-child {
      text-align: center;
    }

    thead {
      display: table-header-group;
    }

    tr {
      break-inside: avoid;
    }

    .day {
      font-weight: 700;
      background: #f1f5f9;
      color: #334155;
      break-after: avoid;
    }

    .day td {
      padding: 8px;
    }

    tbody tr:not(.day):nth-child(even) {
      background: #fafafa;
    }

    .footer {
      margin-top: 22px;
      padding-top: 10px;
      border-top: 1px solid #cbd5e1;
      color: #64748b;
      font-size: 9px;
    }

    @media screen and (max-width: 600px) {
      body {
        width: calc(100% - 12px);
        margin: 6px auto;
        padding: 12px;
      }

      table {
        font-size: 9px;
      }

      th, td {
        padding: 7px 4px;
      }

      .metric {
        padding: 8px;
      }
    }

    @media print {
      html {
        background: #ffffff;
      }

      body {
        width: auto;
        max-width: none;
        min-height: 0;
        margin: 0;
        padding: 0;
        box-shadow: none;
      }

      * {
        print-color-adjust: exact;
        -webkit-print-color-adjust: exact;
      }
    }
  `;

  doc.head.appendChild(style);

  function add(
    tag: string,
    text: string,
    parent: HTMLElement = doc.body,
    className = ""
  ) {
    const element = doc.createElement(tag);
    element.textContent = text;
    if (className) element.className = className;
    parent.appendChild(element);
    return element;
  }



  add("h1", "Call History Report");

  add("p", `Phone number: ${number}`, doc.body, "meta");

  add(
    "p",
    `Generated: ${new Date().toLocaleString()}`,
    doc.body,
    "meta"
  );

  const ordered = [...records].sort(
    (a, b) =>
      new Date(b.created_at).getTime() -
      new Date(a.created_at).getTime()
  );

  const answered = ordered.filter(
    (call) => /^(answered|completed)$/i.test(call.status)
  ).length;

  const unsuccessful = ordered.filter(
    (call) =>
      /unanswered|no.answer|missed|declined|busy|rejected|failed|cancel/i.test(call.status)
  ).length;

  const summary = add("div", "", doc.body, "summary");

  for (const metric of [
    { label: "Recorded calls", value: ordered.length },
    { label: "Answered / completed", value: answered },
    { label: "Unsuccessful calls", value: unsuccessful },
  ]) {
    const box = add("div", "", summary, "metric");
    add("strong", String(metric.value), box);
    add("span", metric.label, box);
  }

  const table = doc.createElement("table");
  doc.body.appendChild(table);

  const head = table.createTHead();
  const header = head.insertRow();

  for (const label of [
    "S/N",
    "Date",
    "Time",
    "Direction",
    "Call status",
  ]) {
    const cell = doc.createElement("th");
    cell.textContent = label;
    header.appendChild(cell);
  }

  const body = table.createTBody();
  let previousDay = "";

  ordered.forEach((call, index) => {
    const day = dateLabel(call.created_at);

    if (day !== previousDay) {
      const dayRow = body.insertRow();
      dayRow.className = "day";

      const cell = dayRow.insertCell();
      cell.colSpan = 5;
      cell.textContent = day;

      previousDay = day;
    }

    const row = body.insertRow();

    const values = [
      String(index + 1),
      day,
      new Date(call.created_at).toLocaleTimeString(
        undefined,
        {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }
      ),
      call.direction || "Not recorded",
      statusLabel(call.status),
    ];

    for (const value of values) {
      row.insertCell().textContent = value;
    }
  });

  add(
    "p",
    "Confidential call activity report. Includes records currently available in the selected workspace history. Unknown call outcomes and directions have not been inferred.",
    doc.body,
    "footer"
  );

  printAction.disabled = false;
  closeAction.focus();
}

export default function JaadCallHistoryCards({
  history,
  onRedial,
}: Props) {
  const [search, setSearch] = useState("");
  const [period, setPeriod] = useState("all");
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

  const cutoff = period === "all"
    ? 0
    : Date.now() - Number(period) * 86400000;

  const visible = groups.filter((group) => {
    const query = search.trim().toLowerCase();

    const matches =
      group.key.includes(normalize(query)) ||
      contactName(group.latest).toLowerCase().includes(query);

    return matches &&
      new Date(group.latest.created_at).getTime() >= cutoff;
  });

  const active = groups.find((group) => group.key === selected);

  const days = new Map<string, CallRecord[]>();

  for (const call of active?.records ?? []) {
    const day = dateLabel(call.created_at);
    const records = days.get(day) ?? [];
    records.push(call);
    days.set(day, records);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-white text-slate-900 dark:bg-[#0d1420] dark:text-slate-100">

      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-200 px-3 py-3 dark:border-slate-700">
        <div className="relative min-w-[150px] flex-1">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="10.5" cy="10.5" r="6.5" />
              <path d="m16 16 5 5" />
            </svg>
          </span>

          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name or phone number"
            aria-label="Search call history"
            className="w-full rounded-lg border border-slate-300 bg-slate-50 py-2 pl-9 pr-3 text-xs outline-none focus:border-red-500 dark:border-slate-600 dark:bg-[#1b2535]"
          />
        </div>

        <select
          value={period}
          onChange={(e) => setPeriod(e.target.value)}
          aria-label="Filter recent calls"
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-600 dark:bg-[#1b2535]"
        >
          <option value="all">All time</option>
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
          <option value="90">Last 90 days</option>
        </select>

        <span className="text-xs text-slate-500 dark:text-slate-400">
          {visible.length} contacts
        </span>
      </div>

      <div className={`grid min-h-0 flex-1 gap-3 overflow-y-auto p-3 ${active ? "grid-cols-1 xl:grid-cols-[minmax(0,2fr)_minmax(260px,1fr)]" : "grid-cols-1"}`}>

        <div className="min-h-0 min-w-0 overflow-y-auto">

          {visible.length === 0 ? (
            <p className="py-12 text-center text-sm text-slate-500">
              No matching call records
            </p>
          ) : (
            <div className="grid grid-cols-1 content-start gap-3 sm:grid-cols-2 xl:grid-cols-3">

              {visible.map((group) => {
                const latest = group.latest;
                const style = statusStyle(latest.status);
                const name = contactName(latest);
                const isSelected = selected === group.key;

                return (
                  <article
                    key={group.key}
                    className={`min-w-0 rounded-xl border p-3 transition-colors ${isSelected ? "border-red-500 ring-1 ring-red-500" : "border-slate-200 hover:border-slate-400 dark:border-slate-700"} bg-slate-50 dark:bg-gradient-to-br dark:from-[#182231] dark:to-[#101722]`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelected(group.key)}
                      aria-pressed={isSelected}
                      className="flex w-full min-w-0 items-center gap-2 text-left"
                    >
                      <Avatar call={latest} />

                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-sm font-bold leading-snug">
                          {name || latest.number}
                        </span>

                        {name && (
                          <span className="mt-1 block break-all text-xs text-slate-500 dark:text-slate-300">
                            {latest.number}
                          </span>
                        )}

                        <span className="mt-1 block text-[11px] text-slate-500 dark:text-slate-400">
                          {group.records.length} calls
                        </span>
                      </span>

                      <span className="shrink-0 text-lg text-slate-400">
                        ›
                      </span>
                    </button>

                    <div className={`mt-3 flex items-center gap-1.5 text-xs font-bold ${style.text}`}>
                      <span>{style.icon}</span>
                      {statusLabel(latest.status)}
                    </div>

                    <div className="mt-2 text-[11px] leading-relaxed text-slate-500 dark:text-slate-300">
                      Last call: {dateLabel(latest.created_at)}
                      <div>{timeLabel(latest.created_at)}</div>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onRedial(latest.number)}
                        className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-red-600 px-2 py-2 text-xs font-bold text-white hover:bg-red-700"
                      >
                        <PhoneIcon size={13} />
                        Redial
                      </button>

                      <button
                        type="button"
                        onClick={() => setSelected(group.key)}
                        className="flex-1 rounded-lg border border-slate-300 bg-slate-100 px-2 py-2 text-xs font-semibold dark:border-[#30445f] dark:bg-[#203653] dark:text-slate-100"
                      >
                        History
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>

        {active && (
          <section
            aria-label="Selected contact call history"
            className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-slate-300 bg-white dark:border-slate-600 dark:bg-[#101722]"
          >
            <div className="shrink-0 border-b border-slate-200 p-4 dark:border-slate-700">

              <div className="flex items-center gap-3">
                <Avatar call={active.latest} large />

                <div className="min-w-0 flex-1">
                  <h3 className="break-words text-base font-bold">
                    {contactName(active.latest) || active.latest.number}
                  </h3>

                  {contactName(active.latest) && (
                    <p className="mt-1 break-all text-xs text-slate-500 dark:text-slate-300">
                      {active.latest.number}
                    </p>
                  )}

                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {active.records.length} recorded calls
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    printCallHistory(
                      active.latest.number,
                      active.records
                    )
                  }
                  title="Print call history or save as PDF"
                  className="flex shrink-0 items-center gap-1.5 self-start rounded-md border border-slate-300 px-2 py-1.5 text-[11px] font-semibold hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-700"
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M6 9V3h12v6" />
                    <path d="M6 18H3V9h18v9h-3" />
                    <path d="M6 14h12v7H6z" />
                  </svg>
                  Print PDF
                </button>

                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  aria-label="Close call history"
                  className="self-start rounded-md px-2 text-xl text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700"
                >
                  ×
                </button>
              </div>

              <button
                type="button"
                onClick={() => onRedial(active.latest.number)}
                className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-xs font-bold text-white hover:bg-red-700"
              >
                <PhoneIcon />
                Redial
              </button>

              <div className="mt-4">
                <span className="inline-block border-b-[3px] border-red-500 pb-2 text-sm font-bold">
                  Call history
                </span>
              </div>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
              {Array.from(days.entries()).map(([day, records]) => (
                <div key={day}>
                  <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-100 px-3 py-2 dark:bg-[#1b2535]">
                    <span className="text-xs font-bold">
                      {day}
                    </span>

                    <span className="shrink-0 rounded-full bg-slate-200 px-2 py-1 text-[10px] font-semibold dark:bg-slate-700">
                      {records.length} calls
                    </span>
                  </div>

                  {records.map((call) => {
                    const style = statusStyle(call.status);

                    return (
                      <div
                        key={call.id}
                        className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-2 py-3 dark:border-slate-800"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${style.badge}`}>
                            <PhoneIcon size={13} />
                          </span>

                          <div>
                            <p className="text-xs font-semibold">
                              {timeLabel(call.created_at)}
                            </p>

                            <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
                              {call.direction || "Call record"}
                            </p>
                          </div>
                        </div>

                        <span className={`rounded-full px-2 py-1 text-[10px] font-bold ${style.badge}`}>
                          {statusLabel(call.status)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}