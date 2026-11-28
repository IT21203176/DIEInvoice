import { useEffect, useMemo, useState, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api";
import type { ColumnDefinition, PartyRecord, InvoiceRecord } from "../types";
import { computeTotals, formatAmount, toDateInput, toNumber } from "../format";
import AddColumnModal from "../components/AddColumnModal";
import HomeIcon from "../components/HomeIcon";
import MsCombobox from "../components/MsCombobox";
import VesselCombobox from "../components/VesselCombobox";

const PORT_OPTIONS = ["HIPG", "SLPA - CMB", "SLPA - TRINCO"];

function emptyValues(columns: ColumnDefinition[]) {
  const today = new Date().toISOString().slice(0, 10);
  const values: Record<string, unknown> = {};
  for (const col of columns) {
    if (col.key === "balanceRs") continue;
    values[col.key] = col.key === "date" ? today : "";
  }
  return values;
}

// "  522 " and "522" are treated as the same invoice number
function normalizeInvoiceNo(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

// Loads EVERY page of invoices (the list API returns at most 50 per page)
async function fetchAllInvoices(): Promise<InvoiceRecord[]> {
  const first = await api.listInvoices("", 1);
  let all = [...first.items];
  for (let p = 2; p <= first.pages; p++) {
    const next = await api.listInvoices("", p);
    all = all.concat(next.items);
  }
  return all;
}

function MoneyInput({
  value,
  onChange,
}: {
  value: unknown;
  onChange: (value: number | "") => void;
}) {
  const [focused, setFocused] = useState(false);
  const [text, setText] = useState("");

  return (
    <input
      type="text"
      inputMode="decimal"
      value={focused ? text : formatAmount(value)}
      onFocus={() => {
        setFocused(true);
        setText(value === "" || value == null ? "" : String(value).replace(/,/g, ""));
      }}
      onChange={(e) => {
        const raw = e.target.value.replace(/[^\d.,]/g, "");
        setText(raw);
        if (raw.trim() === "" || raw === ".") {
          onChange("");
          return;
        }
        onChange(toNumber(raw));
      }}
      onBlur={() => {
        setFocused(false);
        if (text.trim() === "" || text === ".") {
          onChange("");
          return;
        }
        onChange(toNumber(text));
      }}
      className="w-full bg-transparent px-2 py-2 text-right outline-none tabular-nums"
    />
  );
}

export default function RecordsPage() {
  const navigate = useNavigate();
  const formRef = useRef<HTMLElement>(null);
  const [columns, setColumns] = useState<ColumnDefinition[]>([]);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [addColOpen, setAddColOpen] = useState(false);
  const [editingCol, setEditingCol] = useState<ColumnDefinition | null>(null);
  const [parties, setParties] = useState<PartyRecord[]>([]);
  const [vesselNames, setVesselNames] = useState<string[]>([]);
  const [existingInvoiceNos, setExistingInvoiceNos] = useState<Set<string>>(new Set());

  const visibleColumns = useMemo(() => {
    const seen = new Set<string>();
    return columns.filter((c) => {
      if (c.key === "balanceRs" || seen.has(c.key)) return false;
      seen.add(c.key);
      return true;
    });
  }, [columns]);

  const leftColumns = useMemo(
    () => visibleColumns.filter((c) => !c.isCharge && c.key !== "advanceRs" && c.key !== "balanceRs"),
    [visibleColumns]
  );
  const chargeColumns = useMemo(
    () =>
      visibleColumns.filter(
        (c) => c.isCharge && c.type === "float" && c.key !== "advanceRs" && c.key !== "balanceRs"
      ),
    [visibleColumns]
  );
  const advanceCol = useMemo(
    () => visibleColumns.find((c) => c.key === "advanceRs") ?? null,
    [visibleColumns]
  );

  const totals = useMemo(() => computeTotals(values, columns), [values, columns]);

  const typedInvoiceNo = normalizeInvoiceNo(values.invoiceNo);
  const invoiceNoExists = typedInvoiceNo !== "" && existingInvoiceNos.has(typedInvoiceNo);

  async function loadColumns() {
    setLoading(true);
    setError("");
    try {
      const [cols, partyList] = await Promise.all([api.listColumns(), api.listParties()]);
      setColumns(cols);
      setParties(partyList);
      setValues((prev) => {
        const next = emptyValues(cols);
        return Object.keys(prev).length ? { ...next, ...prev } : next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load columns");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadColumns();
  }, []);

  // Load all saved invoices once: used for vessel suggestions AND the duplicate invoice-number check
  useEffect(() => {
    void (async () => {
      try {
        const invoices = await fetchAllInvoices();

        const unique = new Map<string, string>();
        const nos = new Set<string>();
        for (const inv of invoices) {
          const name = String(inv.values?.vessel ?? "").trim();
          if (name && !unique.has(name.toLowerCase())) {
            unique.set(name.toLowerCase(), name);
          }
          const no = normalizeInvoiceNo(inv.values?.invoiceNo);
          if (no) nos.add(no);
        }
        setVesselNames([...unique.values()].sort((a, b) => a.localeCompare(b)));
        setExistingInvoiceNos(nos);
      } catch {
        // Suggestions / duplicate hint are optional: the form still works if this fails
      }
    })();
  }, []);

  function setField(key: string, value: unknown) {
    setValues((prev) => ({ ...prev, [key]: value }));
  }

  async function saveRecord() {
    setError("");

    if (invoiceNoExists) {
      setError(`Invoice No. "${String(values.invoiceNo).trim()}" already exists. Please enter a different number.`);
      return;
    }

    setSaving(true);
    try {
      // Re-check with fresh data right before saving, in case a record was added meanwhile
      const latest = await fetchAllInvoices();
      const latestNos = new Set(latest.map((inv) => normalizeInvoiceNo(inv.values?.invoiceNo)).filter(Boolean));
      setExistingInvoiceNos(latestNos);
      if (typedInvoiceNo && latestNos.has(typedInvoiceNo)) {
        setError(`Invoice No. "${String(values.invoiceNo).trim()}" already exists. Please enter a different number.`);
        return;
      }

      const created = await api.createInvoice({ values });
      navigate(`/invoice/${created.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function saveColumnEdit() {
    if (!editingCol) return;
    await api.updateColumn(editingCol._id, { label: editingCol.label, isCharge: editingCol.isCharge });
    setEditingCol(null);
    await loadColumns();
  }

  async function removeColumn(col: ColumnDefinition) {
    if (col.isSystem) return;
    if (!confirm(`Remove column "${col.label}"? Data in this column will be deleted.`)) return;
    await api.deleteColumn(col._id);
    await loadColumns();
  }

  function renderLabel(col: ColumnDefinition) {
    return (
      <div className="flex items-center gap-1">
        <span>{col.label}</span>
        {col.isCharge && <span className="rounded bg-gold/20 px-1 text-[10px] text-navy">Rs</span>}
        {!col.isSystem && (
          <>
            <button type="button" className="text-[10px] text-navy/60" onClick={() => setEditingCol(col)}>
              edit
            </button>
            <button type="button" className="text-[10px] text-red-600" onClick={() => void removeColumn(col)}>
              ×
            </button>
          </>
        )}
      </div>
    );
  }

  function selectParty(name: string, address: string) {
    setValues((prev) => ({ ...prev, ms: name, address }));
  }

  function renderFieldInput(col: ColumnDefinition) {
    if (col.key === "ms") {
      return (
        <MsCombobox
          value={String(values.ms ?? "")}
          parties={parties}
          onChange={(name) => setField("ms", name)}
          onSelect={selectParty}
        />
      );
    }
    if (col.key === "vessel") {
      return (
        <VesselCombobox
          value={String(values.vessel ?? "")}
          suggestions={vesselNames}
          onChange={(name) => setField("vessel", name)}
        />
      );
    }
    if (col.key === "port") {
      return (
        <select
          value={String(values.port ?? "")}
          onChange={(e) => setField("port", e.target.value)}
          className="w-full bg-transparent px-2 py-2 outline-none"
        >
          <option value="">Select port</option>
          {PORT_OPTIONS.map((port) => (
            <option key={port} value={port}>
              {port}
            </option>
          ))}
        </select>
      );
    }
    if (col.key === "invoiceNo") {
      return (
        <div className="flex items-center gap-2">
          <input
            value={String(values.invoiceNo ?? "")}
            onChange={(e) => setField("invoiceNo", e.target.value)}
            aria-invalid={invoiceNoExists}
            className={`min-w-0 flex-1 bg-transparent px-2 py-2 outline-none ${
              invoiceNoExists ? "text-red-700" : ""
            }`}
          />
          {invoiceNoExists && (
            <span role="alert" className="shrink-0 whitespace-nowrap pr-2 text-xs font-medium text-red-600">
              ⚠ Already exists
            </span>
          )}
        </div>
      );
    }
    if (col.type === "date") {
      return (
        <input
          type="date"
          value={toDateInput(values[col.key])}
          onChange={(e) => setField(col.key, e.target.value)}
          className="w-full bg-transparent px-2 py-2 outline-none"
        />
      );
    }
    if (col.type === "float") {
      return <MoneyInput value={values[col.key]} onChange={(v) => setField(col.key, v)} />;
    }
    return (
      <input
        value={String(values[col.key] ?? "")}
        onChange={(e) => setField(col.key, e.target.value)}
        className="w-full bg-transparent px-2 py-2 outline-none"
      />
    );
  }

  function renderRows(cols: ColumnDefinition[]) {
    return cols.map((col) => {
      const dup = col.key === "invoiceNo" && invoiceNoExists;
      return (
        <tr key={col.key} className={`h-11 border-t border-black/10 ${dup ? "bg-red-50" : ""}`}>
          <th className="w-[40%] bg-paper/80 px-3 py-0 text-left align-middle font-medium text-navy">{renderLabel(col)}</th>
          <td className="px-1 py-0 align-middle">{renderFieldInput(col)}</td>
        </tr>
      );
    });
  }

  function handleEnterNavigation(e: React.KeyboardEvent<HTMLElement>) {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    // Let components like MsCombobox use Enter for their own purpose first
    if (e.defaultPrevented) return;

    const target = e.target as HTMLElement;
    if (target.tagName !== "INPUT" && target.tagName !== "SELECT") return;

    const fields = Array.from(
      formRef.current?.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
        "input:not([type=hidden]):not([type=checkbox]):not([disabled]):not([readonly]), select:not([disabled])"
      ) ?? []
    );
    const index = fields.indexOf(target as HTMLInputElement | HTMLSelectElement);
    if (index === -1) return;

    e.preventDefault();
    const next = fields[index + 1];
    if (next) {
      next.focus();
      if (next instanceof HTMLInputElement) {
        try {
          next.select(); // not supported on date inputs, so wrapped in try
        } catch {
          /* ignore */
        }
      }
    }
  }

  return (
    <div className="min-h-screen">
      <header className="no-print border-b border-black/10 bg-navy text-white">
        <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-4">
          <Link
            to="/"
            aria-label="Home"
            title="Home"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-white hover:bg-white/10"
          >
            <HomeIcon />
          </Link>
          <div className="min-w-0 flex-1">
            <h1 className="font-serif text-2xl leading-tight tracking-wide">Add Invoice Record</h1>
            <p className="text-xs leading-tight text-white/70">Enter details and save a new invoice</p>
          </div>
          <button onClick={() => setAddColOpen(true)} className="shrink-0 rounded-md bg-white/10 px-3 py-2 text-sm hover:bg-white/20">
            Add Column
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-4">
        {error && (
          <div className="mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
        )}

        {editingCol && (
          <div className="mb-3 flex flex-wrap items-end gap-3 rounded-lg border border-gold/40 bg-white p-3">
            <div>
              <label className="text-xs text-gray-500">Column label</label>
              <input
                value={editingCol.label}
                onChange={(e) => setEditingCol({ ...editingCol, label: e.target.value })}
                className="mt-1 block rounded-md border px-2 py-1 text-sm"
              />
            </div>
            {editingCol.type === "float" && !editingCol.isSystem && (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={editingCol.isCharge}
                  onChange={(e) => setEditingCol({ ...editingCol, isCharge: e.target.checked })}
                />
                Charge column
              </label>
            )}
            <button onClick={() => void saveColumnEdit()} className="rounded-md bg-navy px-3 py-1.5 text-sm text-white">
              Save column
            </button>
            <button onClick={() => setEditingCol(null)} className="text-sm text-gray-500">
              Cancel
            </button>
          </div>
        )}

        {loading ? (
          <div className="rounded-lg border border-black/10 bg-white px-4 py-10 text-center text-gray-500">
            Loading form…
          </div>
        ) : (
          <section
            ref={formRef}
            onKeyDown={handleEnterNavigation}
            className="rounded-lg border border-black/10 bg-white shadow-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-t-lg bg-navy px-4 py-3 text-white">
              <div className="text-sm font-semibold">New invoice</div>
              <button
                disabled={saving || invoiceNoExists}
                onClick={() => void saveRecord()}
                title={invoiceNoExists ? "This Invoice No. already exists" : undefined}
                className="rounded bg-gold px-3 py-1.5 text-sm font-semibold text-navy disabled:opacity-50"
              >
                {saving ? "Saving…" : "Save Invoice"}
              </button>
            </div>
            <div className="grid lg:grid-cols-2">
              <table className="w-full border-collapse text-sm lg:border-r lg:border-black/10">
                <tbody>{renderRows(leftColumns)}</tbody>
              </table>
              <table className="w-full border-collapse text-sm">
                <tbody>
                  {renderRows(chargeColumns)}
                  <tr className="h-11 border-t border-black/20 bg-paper/50">
                    <th className="w-[40%] px-3 py-0 text-left align-middle font-semibold text-navy">Total Rs.</th>
                    <td className="px-3 py-0 text-right align-middle font-semibold tabular-nums">
                      {formatAmount(totals.totalRs || 0)}
                    </td>
                  </tr>
                  {advanceCol ? (
                    <tr className="h-11 border-t border-black/10">
                      <th className="w-[40%] bg-paper/80 px-3 py-0 text-left align-middle font-medium text-navy">
                        {renderLabel(advanceCol)}
                      </th>
                      <td className="px-1 py-0 align-middle">{renderFieldInput(advanceCol)}</td>
                    </tr>
                  ) : null}
                  <tr className="h-11 border-t border-black/10 bg-paper/50">
                    <th className="w-[40%] px-3 py-0 text-left align-middle font-semibold text-navy">Balance Rs.</th>
                    <td className="px-3 py-0 text-right align-middle font-semibold tabular-nums">
                      {formatAmount(totals.balanceRs)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>

      <AddColumnModal
        open={addColOpen}
        onClose={() => setAddColOpen(false)}
        onSubmit={async (payload) => {
          await api.addColumn(payload);
          await loadColumns();
        }}
      />
    </div>
  );
}