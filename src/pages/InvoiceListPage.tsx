import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import * as XLSX from "xlsx";
import { api } from "../api";
import type { ColumnDefinition, InvoiceRecord } from "../types";
import { formatAmount, formatDateDisplay } from "../format";
import HomeIcon from "../components/HomeIcon";

const PAGE_SIZE = 50;

type Filters = {
  ms: string; // exact M/S (dropdown)
  date: string; // yyyy-mm-dd from <input type="date">
  invoiceNo: string;
  vessel: string;
  vehicle: string;
  chassisNo: string;
};

const EMPTY_FILTERS: Filters = { ms: "", date: "", invoiceNo: "", vessel: "", vehicle: "", chassisNo: "" };

const fieldClass =
  "w-full rounded-md border border-black/15 bg-white px-3 py-2 text-sm text-gray-800 outline-none transition " +
  "placeholder:text-gray-400 focus:border-navy focus:ring-2 focus:ring-navy/20";
const labelClass = "mb-1 block text-xs font-semibold uppercase tracking-wide text-navy/80";

function str(v: unknown): string {
  return String(v ?? "").trim();
}

// "2026-11-28" -> "28/11/2026" (same format the table displays)
function isoToDisplay(iso: string): string {
  const [y, m, d] = iso.split("-");
  return y && m && d ? `${d}/${m}/${y}` : "";
}


function safeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|]+/g, "_").trim() || "M-S";
}

// Builds and downloads an .xlsx in the browser for ONE M/S (all of its invoices)
async function downloadExcelForMs(ms: string) {
  const [columns, first] = await Promise.all([api.listColumns(), api.listInvoices("", 1)]);
  let all = [...first.items];
  for (let p = 2; p <= first.pages; p++) {
    const next = await api.listInvoices("", p);
    all = all.concat(next.items);
  }
  const records = all.filter((r) => str(r.values.ms) === ms);
  if (records.length === 0) throw new Error(`No invoices found for ${ms}`);

  // Unique columns, in their defined order
  const seen = new Set<string>();
  const cols = columns.filter((c: ColumnDefinition) => (seen.has(c.key) ? false : (seen.add(c.key), true)));

  type Col = { label: string; get: (r: InvoiceRecord) => unknown };
  const sheetCols: Col[] = [];
  for (const c of cols) {
    if (c.key === "totalRs") sheetCols.push({ label: "Total Rs.", get: (r) => r.totalRs });
    else if (c.key === "balanceRs") continue; // added last, below
    else if (c.type === "date") sheetCols.push({ label: c.label, get: (r) => formatDateDisplay(r.values[c.key]) });
    else if (c.type === "float")
      sheetCols.push({
        label: c.label,
        get: (r) => {
          const v = r.values[c.key];
          const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/,/g, ""));
          return v === "" || v == null || Number.isNaN(n) ? "" : n;
        },
      });
    else sheetCols.push({ label: c.label, get: (r) => r.values[c.key] ?? "" });
  }
  if (!cols.some((c) => c.key === "totalRs")) sheetCols.push({ label: "Total Rs.", get: (r) => r.totalRs });
  sheetCols.push({ label: "Balance Rs.", get: (r) => r.balanceRs });

  const rows = [sheetCols.map((c) => c.label), ...records.map((r) => sheetCols.map((c) => c.get(r)))];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws["!cols"] = sheetCols.map((c, i) => ({
    wch: Math.min(40, Math.max(c.label.length, ...rows.slice(1).map((row) => String(row[i] ?? "").length)) + 2),
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Invoices");
  XLSX.writeFile(wb, `DIASON-invoices-${safeFileName(ms)}.xlsx`);
}

export default function InvoiceListPage() {
  const [items, setItems] = useState<InvoiceRecord[]>([]);
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [exportingMs, setExportingMs] = useState(false);
  const [error, setError] = useState("");
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Loads every page for the current header search so the filters below
  // work across ALL records, not just the 50 shown on one page.
  async function loadAll(term: string) {
    setLoading(true);
    setError("");
    try {
      const first = await api.listInvoices(term, 1);
      let all = [...first.items];
      for (let p = 2; p <= first.pages; p++) {
        const next = await api.listInvoices(term, p);
        all = all.concat(next.items);
      }
      setItems(all);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load invoices");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll(search);
  }, [search]);

  useEffect(() => {
    const t = setTimeout(() => setSearch(q), 300);
    return () => clearTimeout(t);
  }, [q]);

  function setFilter<K extends keyof Filters>(key: K, value: Filters[K]) {
    setFilters((prev) => ({ ...prev, [key]: value }));
    setPage(1);
  }

  const msOptions = useMemo(() => {
    const set = new Set<string>();
    items.forEach((r) => {
      const v = str(r.values.ms);
      if (v) set.add(v);
    });
    if (filters.ms) set.add(filters.ms);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [items, filters.ms]);

  const filtered = useMemo(() => {
    const has = (value: unknown, needle: string) => str(value).toLowerCase().includes(needle.trim().toLowerCase());
    const wantedDate = filters.date ? isoToDisplay(filters.date) : "";
    return items.filter((r) => {
      if (filters.ms && str(r.values.ms) !== filters.ms) return false;
      if (wantedDate && formatDateDisplay(r.values.date) !== wantedDate) return false;
      if (filters.invoiceNo && !has(r.values.invoiceNo, filters.invoiceNo)) return false;
      if (filters.vessel && !has(r.values.vessel, filters.vessel)) return false;
      if (filters.vehicle && !has(r.values.vehicle, filters.vehicle)) return false;
      if (filters.chassisNo && !has(r.values.chassisNo, filters.chassisNo)) return false;
      return true;
    });
  }, [items, filters]);

  const total = filtered.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const currentPage = Math.min(page, pages);
  const pageItems = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const filtersActive = Object.values(filters).some(Boolean);

  async function confirmDelete() {
    if (!deleteId) return;
    setDeleting(true);
    try {
      await api.deleteInvoice(deleteId);
      setItems((prev) => prev.filter((r) => r.id !== deleteId));
      setDeleteId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setDeleting(false);
    }
  }

  // All records (unchanged behaviour)
  async function exportExcel() {
    setExporting(true);
    setError("");
    try {
      await api.exportExcel();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed");
    } finally {
      setExporting(false);
    }
  }

  // Only the selected M/S
  async function exportExcelByMs() {
    if (!filters.ms) return;
    setExportingMs(true);
    setError("");
    try {
      await downloadExcelForMs(filters.ms);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed");
    } finally {
      setExportingMs(false);
    }
  }

  return (
    <div className="min-h-screen">
      <header className="border-b border-black/10 bg-navy text-white">
        <div className="mx-auto flex max-w-7xl items-center gap-4 px-4 py-4">
          <Link
            to="/"
            aria-label="Home"
            title="Home"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-white hover:bg-white/10"
          >
            <HomeIcon />
          </Link>
          <div className="min-w-0 flex-1">
            <h1 className="font-serif text-2xl leading-tight tracking-wide">View Invoices</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search invoices…"
              className="w-64 rounded-md border border-white/20 bg-white/10 px-3 py-2 text-sm text-white placeholder:text-white/50 outline-none"
            />
            <Link to="/add" className="rounded-md bg-gold px-3 py-2 text-sm font-semibold text-navy">
              Add Invoice Record
            </Link>
            <button
              disabled={exporting}
              onClick={() => void exportExcel()}
              className="rounded-md bg-white px-3 py-2 text-sm font-semibold text-navy disabled:opacity-50"
            >
              {exporting ? "Exporting…" : "Import to Excel"}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-4">
        {error && (
          <div className="mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
        )}

        {/* ===== Filter section (same width as the table, so left/right edges line up) ===== */}
        <section className="mb-4 rounded-lg border border-black/10 bg-white p-4 shadow-sm">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-navy">Filter Invoices</h2>
            <div className="flex flex-wrap items-center gap-2">
              {filters.ms && (
                <button
                  onClick={() => void exportExcelByMs()}
                  disabled={exportingMs || total === 0}
                  className="rounded-md bg-gold px-3 py-1.5 text-sm font-semibold text-navy transition hover:brightness-95 disabled:opacity-50"
                  title={`Export only records of ${filters.ms}`}
                >
                  {exportingMs ? "Exporting…" : "Import to Excel by M/S."}
                </button>
              )}
              <button
                onClick={() => {
                  setFilters(EMPTY_FILTERS);
                  setPage(1);
                }}
                disabled={!filtersActive}
                className="rounded-md border border-black/15 px-3 py-1.5 text-sm font-medium text-gray-700 transition hover:bg-gray-50 disabled:opacity-40"
              >
                Clear filters
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <div>
              <label className={labelClass} htmlFor="f-ms">M/S.</label>
              <select id="f-ms" value={filters.ms} onChange={(e) => setFilter("ms", e.target.value)} className={fieldClass}>
                <option value="">All</option>
                {msOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass} htmlFor="f-date">Date</label>
              <input id="f-date" type="date" value={filters.date} onChange={(e) => setFilter("date", e.target.value)} className={fieldClass} />
            </div>
            <div>
              <label className={labelClass} htmlFor="f-inv">Invoice No.</label>
              <input id="f-inv" value={filters.invoiceNo} onChange={(e) => setFilter("invoiceNo", e.target.value)} placeholder="e.g. 522" className={fieldClass} />
            </div>
            <div>
              <label className={labelClass} htmlFor="f-vessel">Vessel</label>
              <input id="f-vessel" value={filters.vessel} onChange={(e) => setFilter("vessel", e.target.value)} placeholder="e.g. Jupiter" className={fieldClass} />
            </div>
            <div>
              <label className={labelClass} htmlFor="f-vehicle">Vehicle</label>
              <input id="f-vehicle" value={filters.vehicle} onChange={(e) => setFilter("vehicle", e.target.value)} placeholder="e.g. Mira" className={fieldClass} />
            </div>
            <div>
              <label className={labelClass} htmlFor="f-chassis">Chassis No.</label>
              <input id="f-chassis" value={filters.chassisNo} onChange={(e) => setFilter("chassisNo", e.target.value)} placeholder="e.g. LA350S" className={fieldClass} />
            </div>
          </div>
        </section>

        <div className="overflow-auto rounded-lg border border-black/10 bg-white shadow-sm">
          <table className="w-full min-w-full table-fixed border-collapse text-sm">
            <colgroup>
              <col className="w-[11%]" />
              <col className="w-[13%]" />
              <col className="w-[8%]" />
              <col className="w-[14%]" />
              <col className="w-[8%]" />
              <col className="w-[10%]" />
              <col className="w-[8%]" />
              <col className="w-[8%]" />
              <col className="w-[13%]" />
              <col className="w-[7%]" />
            </colgroup>
            <thead>
              <tr className="bg-navy text-left text-xs uppercase tracking-wide text-white">
                <th className="px-4 py-3">Invoice No.</th>
                <th className="px-4 py-3">M/s.</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Chassis No.</th>
                <th className="px-4 py-3">Vehicle</th>
                <th className="px-4 py-3">Vessel</th>
                <th className="px-4 py-3 text-right">Total Rs.</th>
                <th className="px-4 py-3 text-right">Balance Rs.</th>
                <th className="px-4 py-3">Invoice</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {loading && items.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-10 text-center text-gray-500">
                    Loading invoices…
                  </td>
                </tr>
              ) : pageItems.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-10 text-center text-gray-500">
                    {items.length === 0 ? "No invoices yet. Add a record first." : "No invoices match your filters."}
                  </td>
                </tr>
              ) : (
                pageItems.map((row, idx) => (
                  <tr key={row.id} className={idx % 2 ? "bg-paper/60" : "bg-white"}>
                    <td className="border-t border-black/5 px-4 py-3 font-medium">{String(row.values.invoiceNo ?? "")}</td>
                    <td className="border-t border-black/5 px-4 py-3">{String(row.values.ms ?? "")}</td>
                    <td className="border-t border-black/5 px-4 py-3 whitespace-nowrap">{formatDateDisplay(row.values.date)}</td>
                    <td className="border-t border-black/5 px-4 py-3 break-all">{String(row.values.chassisNo ?? "")}</td>
                    <td className="border-t border-black/5 px-4 py-3">{String(row.values.vehicle ?? "")}</td>
                    <td className="border-t border-black/5 px-4 py-3">{String(row.values.vessel ?? "")}</td>
                    <td className="border-t border-black/5 px-4 py-3 text-right tabular-nums">{formatAmount(row.totalRs)}</td>
                    <td className="border-t border-black/5 px-4 py-3 text-right tabular-nums">{formatAmount(row.balanceRs)}</td>
                    <td className="border-t border-black/5 px-4 py-3">
                      <Link
                        to={`/invoice/${row.id}`}
                        className="inline-block whitespace-nowrap rounded bg-navy px-4 py-2 text-sm font-medium text-white"
                      >
                        View Invoice
                      </Link>
                    </td>
                    <td className="border-t border-black/5 px-4 py-3">
                      <button
                        onClick={() => setDeleteId(row.id)}
                        className="whitespace-nowrap text-sm font-medium text-red-600 hover:underline"
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-3 flex items-center justify-between text-sm text-gray-600">
          <span>
            {total} invoice{total === 1 ? "" : "s"}
            {filtersActive && items.length !== total ? ` (filtered from ${items.length})` : ""}
          </span>
          <div className="flex gap-2">
            <button disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)} className="rounded border px-2 py-1 disabled:opacity-40">
              Previous
            </button>
            <span>
              Page {currentPage} of {pages}
            </span>
            <button disabled={currentPage >= pages} onClick={() => setPage(currentPage + 1)} className="rounded border px-2 py-1 disabled:opacity-40">
              Next
            </button>
          </div>
        </div>
      </main>

      {deleteId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded-lg bg-white p-5 shadow-lg">
            <h2 className="text-lg font-semibold text-navy">Delete invoice?</h2>
            <p className="mt-2 text-sm text-gray-600">
              This record will be permanently removed. This cannot be undone.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                disabled={deleting}
                onClick={() => setDeleteId(null)}
                className="rounded-md border px-4 py-2 text-sm font-medium text-gray-700"
              >
                No
              </button>
              <button
                disabled={deleting}
                onClick={() => void confirmDelete()}
                className="rounded-md bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                {deleting ? "Deleting…" : "Yes"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}