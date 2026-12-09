"use client";

import { useState } from "react";
import { Trash2, X } from "lucide-react";
import { deleteSale } from "@/lib/actions/sale.actions";
import { useModalChrome } from "@/components/ui/useModalChrome";

interface DeleteSaleDialogProps {
  sale: {
    id: string;
    invoiceNumber: string;
    status: string;
  };
  onSuccess: () => void;
}

export function DeleteSaleDialog({ sale, onSuccess }: DeleteSaleDialogProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const handleClose = () => {
    setIsOpen(false);
    setPassword("");
    setError("");
    setSuccess("");
  };

  // Hook harus setelah handleClose (const arrow function — TDZ bila dipakai sebelumnya).
  const modalRef = useModalChrome(handleClose, isOpen);

  const handleDelete = async () => {
    if (sale.status === "CANCELLED") {
      setError("Transaksi ini sudah dibatalkan!");
      return;
    }

    // WS-D item 57: server juga menolak RETURN — cegah dari tombol supaya
    // tidak membuang satu konfirmasi password yang pasti gagal.
    if (sale.status === "RETURN") {
      setError("Transaksi yang sudah di-return tidak dapat dibatalkan!");
      return;
    }

    if (!password) {
      setError("Password konfirmasi wajib diisi!");
      return;
    }

    setLoading(true);
    setError("");
    try {
      const result = await deleteSale(sale.id, password);
      if (result.success) {
        setSuccess(result.message || "Penjualan berhasil dibatalkan (Tutup Buku)");
        setPassword("");
        setTimeout(() => {
          setIsOpen(false);
          onSuccess();
        }, 1000);
      } else {
        setError(result.error || "Gagal memproses pembatalan penjualan");
      }
    } catch {
      setError("Gagal memproses pembatalan penjualan");
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <button
        onClick={() => setIsOpen(true)}
        className="btn-icon-danger"
        aria-label="Batalkan Penjualan (Tutup Buku)"
        title="Batalkan Penjualan (Tutup Buku)"
        disabled={sale.status === "CANCELLED" || sale.status === "RETURN"}
      >
        <Trash2 className="w-4 h-4" />
      </button>

      {isOpen && (
        <div className="modal-overlay" onClick={handleClose}>
          <div ref={modalRef} tabIndex={-1} role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} className="modal-container max-w-md animate-modal-slide-up">
            <div className="modal-header bg-red-600">
              <h2 className="text-xl font-bold text-white flex items-center gap-2">
                <Trash2 className="w-5 h-5" />
                Batalkan Penjualan (Tutup Buku)
              </h2>
              <button
                onClick={handleClose}
                className="text-white hover:bg-white/20 p-2 rounded-lg transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="modal-body">
              {error && (
                <div className="mb-4 p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-red-400 text-sm">
                  {error}
                </div>
              )}
              {success && (
                <div className="mb-4 p-3 bg-green-500/10 border border-green-500/30 rounded-lg text-green-400 text-sm">
                  {success}
                </div>
              )}
              
              <div className="text-center py-2">
                <div className="w-12 h-12 bg-red-500/15 rounded-full flex items-center justify-center mx-auto mb-3">
                  <Trash2 className="w-6 h-6 text-red-400" />
                </div>
                <p className="text-stone-300 text-sm mb-1 font-semibold">
                  Apakah Anda yakin ingin membatalkan penjualan ini?
                </p>
                <p className="text-xs text-stone-400 mb-2">
                  Invoice: <span className="font-semibold text-[#E5484D]">{sale.invoiceNumber}</span>
                </p>
                <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/20 p-2.5 rounded-lg mt-1 text-left leading-relaxed">
                  <strong>Pemberitahuan Tutup Buku:</strong> Transaksi ini TIDAK dihapus dari database — hanya ditandai sebagai <strong>DIBATALKAN</strong> dan tetap tampil di daftar penjualan sebagai arsip. Stok barang akan dikembalikan ke gudang dan sisa piutang akan dibatalkan. Pembatalan tidak dapat diurungkan dari halaman ini.
                </p>
              </div>

              {/* Password Confirmation field */}
              <div className="mt-4 text-left border-t pt-4">
                <label className="block text-xs font-semibold text-stone-300 uppercase tracking-wider mb-1">
                  Konfirmasi Password
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Masukkan password akun Anda"
                  className="w-full px-3 py-2 border border-white/15 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-[#E5484D] focus:border-red-500 text-base"
                  required
                />
              </div>
            </div>

            <div className="modal-footer">
              <button
                type="button"
                onClick={handleClose}
                className="btn-secondary text-sm"
                disabled={loading}
              >
                Batal
              </button>
              <button
                onClick={handleDelete}
                className="btn-danger text-sm"
                disabled={loading}
              >
                {loading ? (
                  <>
                    <div className="spinner"></div>
                    Membatalkan...
                  </>
                ) : (
                  <>
                    <Trash2 className="w-4 h-4" />
                    Batalkan Penjualan
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}