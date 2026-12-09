"use client";

import { useState } from "react";
import { X, AlertTriangle } from "lucide-react";
import { CustomerDebtData } from "@/types/customer-debt";
import { deleteCustomerDebt } from "@/lib/actions/customer-debt.actions";
import { useToast } from "@/components/ui/toast";
import { formatCurrency } from "@/lib/utils/pos-helpers";
import { useModalChrome } from "@/components/ui/useModalChrome";

interface DeleteDebtDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  debt: CustomerDebtData | null;
  notify?: (message: string, type: "success" | "error" | "info") => void;
}

export function DeleteDebtDialog({
  isOpen,
  onClose,
  onSuccess,
  debt,
  notify: notifyProp,
}: DeleteDebtDialogProps) {
  const modalRef = useModalChrome(onClose, isOpen);
  const [isLoading, setIsLoading] = useState(false);
  const { showToast } = useToast();
  // Pola notify (seperti modal DO): toast milik induk supaya tetap
  // tampil setelah modal ditutup; fallback ke toast lokal bila dipakai sendiri.
  const notify = notifyProp ?? showToast;

  if (!isOpen || !debt) return null;

  const handleDelete = async () => {
    setIsLoading(true);

    try {
      const result = await deleteCustomerDebt(debt.id);

      if (result.success) {
        notify(result.message || "Piutang berhasil dihapus", "success");
        onSuccess();
        onClose();
      } else {
        notify(result.error || "Gagal menghapus piutang", "error");
      }
    } catch (error) {
      console.error("Error deleting debt:", error);
      notify("Terjadi kesalahan", "error");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div ref={modalRef} tabIndex={-1} role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} className="modal-container w-full max-w-md">
        {/* Header */}
        <div className="border-b border-white/10 px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg flex items-center justify-center" style={{ background: "rgba(239, 68, 68, 0.15)", border: "1px solid rgba(239, 68, 68, 0.3)" }}>
              <AlertTriangle className="w-5 h-5 text-red-400" />
            </div>
            <h2 className="text-xl font-bold text-stone-100">Hapus Piutang</h2>
          </div>
          <button
            onClick={onClose}
            aria-label="Tutup"
            className="min-w-[44px] min-h-[44px] p-2 text-stone-400 hover:text-stone-200 hover:bg-white/10 rounded-lg transition-colors flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 space-y-4">
          {/* Debt Info */}
          <div className="glass-card p-4 space-y-2">
            <div className="flex justify-between">
              <span className="text-sm text-stone-400">No. Piutang:</span>
              <span className="font-semibold text-stone-100">{debt.debtNumber}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-sm text-stone-400">Customer:</span>
              <span className="font-semibold text-stone-100">{debt.customer.name}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-sm text-stone-400">Invoice:</span>
              <span className="font-semibold text-stone-100">{debt.sale.invoiceNumber}</span>
            </div>
            <div className="flex justify-between pt-2 border-t border-white/10">
              <span className="text-sm text-stone-400">Total Piutang:</span>
              <span className="text-lg font-bold text-red-400">
                {formatCurrency(debt.totalDebt)}
              </span>
            </div>
          </div>

          {/* Warning */}
          <div className="bg-red-50 border border-red-200 rounded-lg p-4">
            <p className="text-sm text-red-800">
              <strong>Perhatian!</strong> Tindakan ini tidak dapat dibatalkan.
              Piutang akan dihapus secara permanen dari sistem.
            </p>
          </div>

          <p className="text-sm text-stone-400">
            Apakah Anda yakin ingin menghapus piutang ini?
          </p>
        </div>

        {/* Actions */}
        <div className="border-t border-white/10 px-6 py-4 flex gap-3">
          <button
            onClick={onClose}
            className="btn-secondary flex-1"
            disabled={isLoading}
          >
            Batal
          </button>
          <button
            onClick={handleDelete}
            className="btn-danger flex-1"
            disabled={isLoading}
          >
            {isLoading ? "Menghapus..." : "Ya, Hapus"}
          </button>
        </div>
      </div>
    </div>
  );
}