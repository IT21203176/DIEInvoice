import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import html2canvas from "html2canvas";
import { jsPDF } from "jspdf";
import { api } from "../api";
import type { AppSettings, ColumnDefinition, InvoiceRecord, PartyRecord } from "../types";
import InvoiceDocument from "../components/InvoiceDocument";

// Minimal typing for the File System Access API (not yet in all TS DOM libs)
type SaveFilePickerWindow = Window & {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: { description?: string; accept: Record<string, string[]> }[];
  }) => Promise<{
    createWritable: () => Promise<{
      write: (data: Blob) => Promise<void>;
      close: () => Promise<void>;
    }>;
  }>;
};

// 0.1 (smallest file) to 1 (best quality). 0.92 keeps text sharp at a few hundred KB.
const PDF_JPEG_QUALITY = 0.92;

export default function InvoicePage() {
  const { id } = useParams<{ id: string }>();
  const [record, setRecord] = useState<InvoiceRecord | null>(null);
  const [columns, setColumns] = useState<ColumnDefinition[]>([]);
  const [settings, setSettings] = useState<AppSettings>({ companyName: "DIASON ENTERPRISES", documentTitle: "INVOICE" });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [remarks, setRemarks] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [parties, setParties] = useState<PartyRecord[]>([]);

  useEffect(() => {
    if (!id) return;
    void (async () => {
      try {
        const [inv, cols, set, partyList] = await Promise.all([
          api.getInvoice(id),
          api.listColumns(),
          api.getSettings(),
          api.listParties(),
        ]);
        setRecord(inv);
        setColumns(cols);
        setSettings(set);
        setParties(partyList);
        setDraft(inv.values);
        setRemarks(inv.remarks);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load invoice");
      }
    })();
  }, [id]);

  function onChange(key: string, value: unknown) {
    setDraft((prev) => ({ ...prev, [key]: value }));
  }

  async function save() {
    if (!id) return;
    setSaving(true);
    setError("");
    try {
      const updated = await api.updateInvoice(id, { values: draft, remarks });
      setRecord(updated);
      setDraft(updated.values);
      setRemarks(updated.remarks);
      setParties(await api.listParties());
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function savePdf() {
    const sheet = document.getElementById("invoice-sheet");
    if (!sheet) return;
    setBusy(true);
    setError("");
    try {
      const canvas = await html2canvas(sheet, {
        scale: 2,
        useCORS: true,
        backgroundColor: "#ffffff",
        width: sheet.offsetWidth,
        height: sheet.offsetHeight,
        windowWidth: sheet.scrollWidth,
        windowHeight: sheet.scrollHeight,
        scrollX: 0,
        scrollY: 0,
        onclone: (_doc, cloned) => {
          cloned.style.boxShadow = "none";
          cloned.style.margin = "0";
        },
      });
      // JPEG instead of PNG: far smaller. The page background is solid white, so nothing is lost.
      const img = canvas.toDataURL("image/jpeg", PDF_JPEG_QUALITY);
      // compress: true makes jsPDF deflate the PDF streams (otherwise they are stored raw)
      const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageHeight = pdf.internal.pageSize.getHeight();
      pdf.addImage(img, "JPEG", 0, 0, pageWidth, pageHeight, undefined, "FAST");

      const no = String(draft.invoiceNo || record?.values.invoiceNo || "invoice");
      const fileName = `DIASON-Invoice-${no}.pdf`;
      const pdfBlob = pdf.output("blob");

      const picker = (window as SaveFilePickerWindow).showSaveFilePicker;

      if (picker) {
        // Chrome / Edge / Opera: open a native "Save As" dialog
        try {
          const handle = await picker.call(window, {
            suggestedName: fileName,
            types: [
              {
                description: "PDF Document",
                accept: { "application/pdf": [".pdf"] },
              },
            ],
          });
          const writable = await handle.createWritable();
          await writable.write(pdfBlob);
          await writable.close();
        } catch (err) {
          // User pressed Cancel in the Save dialog: do nothing
          if (err instanceof DOMException && err.name === "AbortError") return;
          throw err;
        }
      } else {
        // Fallback for browsers without the File System Access API (Firefox, Safari)
        pdf.save(fileName);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save PDF");
    } finally {
      setBusy(false);
    }
  }

  if (error && !record) {
    return (
      <div className="p-8">
        <p className="text-red-600">{error}</p>
        <Link to="/invoices" className="mt-4 inline-block text-navy underline">
          Back to invoices
        </Link>
      </div>
    );
  }

  if (!record) {
    return <div className="p-8 text-gray-500">Loading invoice…</div>;
  }

  const btnBase =
    "inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold shadow-sm transition " +
    "focus:outline-none focus-visible:ring-2 focus-visible:ring-navy/40 focus-visible:ring-offset-2 " +
    "disabled:cursor-not-allowed disabled:opacity-60";

  return (
    // Full-height column: toolbar stays fixed at the top, only the invoice area scrolls.
    // print: variants restore normal flow so Print Invoice still outputs the whole page.
    <div className="invoice-print-root flex h-screen flex-col overflow-hidden bg-[#d9d3c7] print:block print:h-auto print:overflow-visible">
      {/* ===== Fixed toolbar ===== */}
      <header className="no-print z-20 shrink-0 border-b border-navy/20 bg-[#e8e3d8]/95 shadow-[0_4px_12px_-6px_rgba(15,23,42,0.25)] backdrop-blur">
        <div className="mx-auto flex max-w-[900px] flex-wrap items-center justify-between gap-3 px-4 py-4">
          <Link
            to="/invoices"
            className="inline-flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-medium text-navy transition hover:bg-navy/10"
          >
            <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
              <path
                fillRule="evenodd"
                d="M17 10a.75.75 0 0 1-.75.75H5.612l4.158 3.96a.75.75 0 1 1-1.04 1.08l-5.5-5.25a.75.75 0 0 1 0-1.08l5.5-5.25a.75.75 0 1 1 1.04 1.08L5.612 9.25H16.25A.75.75 0 0 1 17 10Z"
                clipRule="evenodd"
              />
            </svg>
            View Invoices
          </Link>

          <div className="flex flex-wrap items-center gap-2">
            {editing ? (
              <>
                <button
                  onClick={() => {
                    setDraft(record.values);
                    setRemarks(record.remarks);
                    setEditing(false);
                  }}
                  className={`${btnBase} border border-gray-300 bg-white text-gray-700 hover:bg-gray-50`}
                >
                  Cancel
                </button>
                <button
                  onClick={() => void save()}
                  disabled={saving}
                  className={`${btnBase} bg-navy text-white hover:brightness-125`}
                >
                  {saving ? "Saving…" : "Save / Update"}
                </button>
              </>
            ) : (
              <button onClick={() => setEditing(true)} className={`${btnBase} bg-navy text-white hover:brightness-125`}>
                <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                  <path d="M13.586 3.586a2 2 0 1 1 2.828 2.828l-.793.793-2.828-2.828.793-.793ZM11.379 5.793 3 14.172V17h2.828l8.38-8.379-2.83-2.828Z" />
                </svg>
                Edit Invoice
              </button>
            )}

            <button
              onClick={() => window.print()}
              className={`${btnBase} border border-gray-300 bg-white text-gray-800 hover:bg-gray-50`}
            >
              <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                <path
                  fillRule="evenodd"
                  d="M5 2.75C5 1.784 5.784 1 6.75 1h6.5c.966 0 1.75.784 1.75 1.75v3.552c.377.046.752.097 1.126.153A2.212 2.212 0 0 1 18 8.653v4.097A2.25 2.25 0 0 1 15.75 15h-.241l.305 1.984A1.75 1.75 0 0 1 14.084 19H5.915a1.75 1.75 0 0 1-1.73-2.016L4.49 15H4.25A2.25 2.25 0 0 1 2 12.75V8.653c0-1.082.775-2.034 1.874-2.198.374-.056.749-.107 1.126-.153V2.75Zm1.5 0a.25.25 0 0 1 .25-.25h6.5a.25.25 0 0 1 .25.25v3.34a41.3 41.3 0 0 0-7 0V2.75Zm-.5 11.5.4-2.6a.25.25 0 0 1 .25-.15h6.7a.25.25 0 0 1 .25.15l.4 2.6-.18 1.17a.25.25 0 0 1-.25.21H5.915a.25.25 0 0 1-.25-.21L5.5 14.25Z"
                  clipRule="evenodd"
                />
              </svg>
              Print Invoice
            </button>

            <button
              onClick={() => void savePdf()}
              disabled={busy}
              className={`${btnBase} bg-gold text-navy hover:brightness-95`}
            >
              <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                <path d="M10.75 2.75a.75.75 0 0 0-1.5 0v8.614L6.295 8.235a.75.75 0 1 0-1.09 1.03l4.25 4.5a.75.75 0 0 0 1.09 0l4.25-4.5a.75.75 0 0 0-1.09-1.03l-2.955 3.129V2.75Z" />
                <path d="M3.5 12.75a.75.75 0 0 0-1.5 0v2.5A2.75 2.75 0 0 0 4.75 18h10.5A2.75 2.75 0 0 0 18 15.25v-2.5a.75.75 0 0 0-1.5 0v2.5c0 .69-.56 1.25-1.25 1.25H4.75c-.69 0-1.25-.56-1.25-1.25v-2.5Z" />
              </svg>
              {busy ? "Preparing…" : "Save PDF"}
            </button>
          </div>
        </div>
        {error && <div className="mx-auto max-w-[900px] px-4 pb-3 text-sm text-red-700">{error}</div>}
      </header>

      {/* ===== Scrollable invoice area (only this part scrolls) ===== */}
      <main className="flex-1 overflow-y-auto scroll-smooth px-4 pb-12 pt-8 print:overflow-visible print:p-0">
        <InvoiceDocument
          record={record}
          columns={columns}
          settings={settings}
          parties={parties}
          editing={editing}
          draft={draft}
          remarks={remarks}
          onChange={onChange}
          onRemarks={setRemarks}
        />
      </main>
    </div>
  );
}