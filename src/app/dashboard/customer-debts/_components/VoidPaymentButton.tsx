"use client";

import { useState } from "react";
import { voidCustomerDebtPayment } from "@/lib/actions/customer-debt.actions";
import { voidSupplierDebtPayment } from "@/lib/actions/supplier-debt.actions";

/**
 * Tombol koreksi pembayaran salah catat (ADMIN+; server yang menolak
 * bila bukan). Alasan wajib — pembayaran tidak dihapus, melainkan
 * dibalik dengan entri pembalik supaya jejak audit utuh.
 */
export function VoidPaymentButton({
  paymentId,
  kind,
  onDone,
}: {
  paymentId: string;
  kind: "customer" | "supplier";
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-xs text-red-300 underline mt-2"
      >
        Koreksi pembayaran ini (salah catat)
      </button>
    );
  }

  const submit = async () => {
    setBusy(true);
    setError(null);
    const result =
      kind === "customer"
        ? await voidCustomerDebtPayment(paymentId, reason)
        : await voidSupplierDebtPayment(paymentId, reason);
    setBusy(false);
    if (!result.success) {
      setError(result.error || "Gagal mengoreksi pembayaran.");
      return;
    }
    setOpen(false);
    setReason("");
    onDone();
  };

  return (
    <div className="mt-2 space-y-2">
      <p className="text-xs text-stone-400">
        Pembayaran akan dibalik (kas + sisa utang kembali seperti sebelum
        pembayaran ini). Catatan aslinya tetap tersimpan.
      </p>
      <input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Alasan koreksi (wajib), mis. salah nominal"
        className="w-full rounded bg-white/5 border border-white/10 px-2 py-1 text-sm"
      />
      {error && <p className="text-xs text-red-300">{error}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          disabled={busy || reason.trim().length < 3}
          onClick={submit}
          className="text-xs bg-red-500/20 text-red-200 px-3 py-1 rounded disabled:opacity-50"
        >
          {busy ? "Memproses..." : "Ya, koreksi"}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => setOpen(false)}
          className="text-xs bg-white/10 px-3 py-1 rounded"
        >
          Batal
        </button>
      </div>
    </div>
  );
}
