"use client";

import { useState, useEffect } from "react";
import { X, FileText, Printer, Camera, ExternalLink, ZoomIn, CheckCircle2 } from "lucide-react";
import { DeliveryStatus } from "@prisma/client";
import { getDeliveryOrderById } from "@/lib/actions/delivery-order.actions";
import { printDeliveryOrder } from "@/lib/utils/delivery-order-generator";
import { format } from "date-fns";
import { id } from "date-fns/locale";
import { DeliveryOrderData } from "@/types/delivery-order";
import { useModalChrome } from "@/components/ui/useModalChrome";

interface DeliveryOrderDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  deliveryOrderId: string | null;
  notify?: (message: string, type: "success" | "error" | "info") => void;
}

interface DeliveryOrderDetail {
  id: string;
  doNumber: string;
  deliveryDate: Date;
  driver: string | null;
  vehicle: string | null;
  notes: string | null;
  proofImage?: string | null;
  status: DeliveryStatus;
  receivedBy: string | null;
  receivedDate: Date | null;
  createdAt: Date;
  customer: {
    code: string;
    name: string;
    phone: string | null;
    address: string | null;
  };
  createdBy: {
    id: string;
    name: string;
    email: string;
  };
  deliveryItems: Array<{
    id: string;
    quantity: number;
    notes: string | null;
    product: {
      code: string;
      name: string;
    };
    unit: {
      name: string;
      symbol: string;
    };
  }>;
  sale?: {
    id: string;
    invoiceNumber: string;
    saleDate: Date;
    grandTotal: number;
  } | null;
}

const statusConfig: Record<DeliveryStatus, { label: string; className: string }> = {
  PENDING: { label: "Menunggu", className: "bg-yellow-500/15 text-yellow-300" },
  IN_TRANSIT: { label: "Dalam Pengiriman", className: "bg-white/10 text-stone-300" },
  DELIVERED: { label: "Terkirim", className: "bg-green-500/15 text-green-300" },
  CANCELLED: { label: "Dibatalkan", className: "bg-red-500/15 text-red-300" },
};

export function DeliveryOrderDetailModal({
  isOpen,
  onClose,
  deliveryOrderId,
  notify,
}: DeliveryOrderDetailModalProps) {
  const modalRef = useModalChrome(onClose, isOpen);
  const [deliveryOrder, setDeliveryOrder] = useState<DeliveryOrderDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [zoomImage, setZoomImage] = useState<string | null>(null);

  useEffect(() => {
    const loadDeliveryOrder = async () => {
      if (!deliveryOrderId) return;

      setIsLoading(true);
      setLoadError(null);
      try {
        const result = await getDeliveryOrderById(deliveryOrderId);
        if (result.success && result.data) {
          setDeliveryOrder(result.data as DeliveryOrderDetail);
        } else {
          setLoadError(result.error || "Surat jalan tidak ditemukan");
        }
      } catch (error) {
        console.error("Error loading delivery order:", error);
        setLoadError("Gagal memuat surat jalan. Periksa koneksi lalu coba lagi.");
      } finally {
        setIsLoading(false);
      }
    };

    if (isOpen && deliveryOrderId) {
      loadDeliveryOrder();
    }
  }, [isOpen, deliveryOrderId]);

  const handlePrint = () => {
    if (deliveryOrder) {
      printDeliveryOrder(deliveryOrder as unknown as DeliveryOrderData).then((ok) => {
        if (!ok) notify?.("Gagal mencetak surat jalan.", "error");
      });
    }
  };

  if (!isOpen) return null;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div ref={modalRef} tabIndex={-1} role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} className="modal-container w-full max-w-4xl max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="sticky top-0 z-10 bg-[#1C1917] border-b border-white/10 px-6 py-4 flex items-center justify-between">
          <h2 className="text-xl font-semibold tracking-tight text-stone-100">Detail Surat Jalan</h2>
          <div className="flex items-center gap-2">
            {deliveryOrder && (
              <button
                onClick={handlePrint}
                className="flex items-center gap-2 px-4 py-2 bg-red-900 text-white rounded-xl hover:bg-red-800 transition-colors"
              >
                <Printer className="w-4 h-4" />
                Print
              </button>
            )}
            <button
              onClick={onClose}
              className="flex shrink-0 items-center justify-center w-8 h-8 rounded-full bg-white/10 text-stone-400 hover:bg-white/15 hover:text-stone-300 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content */}
        {isLoading ? (
          <div className="p-12 text-center">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-[#E5484D] mx-auto"></div>
            <p className="mt-4 text-stone-400">Memuat data...</p>
          </div>
        ) : deliveryOrder ? (
          <div className="p-6 space-y-6">
            {/* DO Info */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="glass-card p-4 space-y-3">
                <h3 className="font-semibold text-stone-100 mb-3">
                  Informasi Surat Jalan
                </h3>
                <div className="space-y-2">
                  <div className="flex justify-between">
                    <span className="text-sm text-stone-400">No. Surat Jalan:</span>
                    <span className="font-semibold">{deliveryOrder.doNumber}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-sm text-stone-400">Status:</span>
                    <span
                      className={`px-2 py-1 text-xs font-medium rounded-full ${ statusConfig[deliveryOrder.status].className }`}
                    >
                      {statusConfig[deliveryOrder.status].label}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-sm text-stone-400">Tanggal Kirim:</span>
                    <span className="text-sm">
                      {format(new Date(deliveryOrder.deliveryDate), "dd MMM yyyy", {
                        locale: id,
                      })}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-sm text-stone-400">Dibuat:</span>
                    <span className="text-sm">
                      {format(new Date(deliveryOrder.createdAt), "dd MMM yyyy HH:mm", {
                        locale: id,
                      })}
                    </span>
                  </div>
                  {deliveryOrder.driver && (
                    <div className="flex justify-between">
                      <span className="text-sm text-stone-400">Pengemudi:</span>
                      <span className="font-semibold">{deliveryOrder.driver}</span>
                    </div>
                  )}
                  {deliveryOrder.vehicle && (
                    <div className="flex justify-between">
                      <span className="text-sm text-stone-400">Kendaraan:</span>
                      <span className="font-semibold">{deliveryOrder.vehicle}</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="glass-card p-4 space-y-3">
                <h3 className="font-semibold text-stone-100 mb-3">
                  Informasi Customer
                </h3>
                <div className="space-y-2">
                  <div className="flex justify-between">
                    <span className="text-sm text-stone-400">Kode:</span>
                    <span className="font-semibold">{deliveryOrder.customer.code}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-sm text-stone-400">Nama:</span>
                    <span className="font-semibold">{deliveryOrder.customer.name}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-sm text-stone-400">Telepon:</span>
                    <span className="text-sm">{deliveryOrder.customer.phone || "-"}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-sm text-stone-400">Alamat:</span>
                    <span className="text-sm text-right max-w-[200px]">
                      {deliveryOrder.customer.address || "-"}
                    </span>
                  </div>
                  {deliveryOrder.sale && (
                    <div className="flex justify-between pt-2 border-t border-white/10">
                      <span className="text-sm text-stone-400">No. Invoice:</span>
                      <span className="font-semibold">
                        {deliveryOrder.sale.invoiceNumber}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Items */}
            <div className="glass-card p-4">
              <h3 className="font-semibold text-stone-100 mb-3 flex items-center gap-2">
                <FileText className="w-4 h-4" />
                Items Pengiriman ({deliveryOrder.deliveryItems.length})
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="bg-white/5 border-b border-white/10">
                    <tr>
                      <th className="px-4 py-2 text-left text-xs font-medium text-stone-400">
                        No.
                      </th>
                      <th className="px-4 py-2 text-left text-xs font-medium text-stone-400">
                        Kode Produk
                      </th>
                      <th className="px-4 py-2 text-left text-xs font-medium text-stone-400">
                        Nama Produk
                      </th>
                      <th className="px-4 py-2 text-center text-xs font-medium text-stone-400">
                        Jumlah
                      </th>
                      <th className="px-4 py-2 text-center text-xs font-medium text-stone-400">
                        Satuan
                      </th>
                      <th className="px-4 py-2 text-left text-xs font-medium text-stone-400">
                        Keterangan
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {deliveryOrder.deliveryItems.map((item, index) => (
                      <tr key={item.id} className="hover:bg-white/5">
                        <td className="px-4 py-3 text-sm">{index + 1}</td>
                        <td className="px-4 py-3 text-sm">{item.product.code}</td>
                        <td className="px-4 py-3 text-sm font-medium">
                          {item.product.name}
                        </td>
                        <td className="px-4 py-3 text-sm text-center font-semibold">
                          {item.quantity}
                        </td>
                        <td className="px-4 py-3 text-sm text-center">
                          {item.unit.name}
                        </td>
                        <td className="px-4 py-3 text-sm text-stone-400">
                          {item.notes || "-"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Received Info */}
            {deliveryOrder.status === "DELIVERED" && (
              <div className="glass-card p-4">
                <h3 className="font-semibold text-stone-100 mb-3">
                  Informasi Penerimaan
                </h3>
                <div className="space-y-2">
                  <div className="flex justify-between">
                    <span className="text-sm text-stone-400">Diterima Oleh:</span>
                    <span className="font-semibold">
                      {deliveryOrder.receivedBy || "-"}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-sm text-stone-400">Tanggal Diterima:</span>
                    <span className="text-sm">
                      {deliveryOrder.receivedDate
                        ? format(
                            new Date(deliveryOrder.receivedDate),
                            "dd MMM yyyy HH:mm",
                            { locale: id }
                          )
                        : "-"}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Foto Bukti Pengiriman */}
            {(() => {
              const proofUrl =
                deliveryOrder.proofImage ||
                (() => {
                  const m1 = (deliveryOrder.notes || "").match(/\[BUKTI_KIRIM\]:\s*([^\s\]\n]+)/);
                  if (m1 && m1[1]) return m1[1].trim();
                  const m2 = (deliveryOrder.notes || "").match(/\[FOTO_LOKASI\]:\s*([^\s\]\n]+)/);
                  if (m2 && m2[1]) return m2[1].trim();
                  return null;
                })();

              if (!proofUrl) return null;

              return (
                <div className="glass-card p-4 space-y-3 border-l-4 border-l-green-500">
                  <div className="flex items-center justify-between">
                    <h3 className="font-semibold text-stone-100 flex items-center gap-2">
                      <Camera className="w-4 h-4 text-green-400" />
                      Foto Bukti Pengiriman
                    </h3>
                    <span className="inline-flex items-center gap-1 text-xs px-2.5 py-0.5 rounded-full bg-green-500/15 text-green-300 font-medium">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Tervalidasi
                    </span>
                  </div>

                  <div className="relative group rounded-xl overflow-hidden border border-white/10 bg-white/5 flex items-center justify-center max-h-72">
                    <img
                      src={proofUrl}
                      alt="Bukti Pengiriman"
                      className="w-full h-auto max-h-72 object-contain rounded-xl cursor-pointer transition-transform duration-200"
                      onClick={() => setZoomImage(proofUrl)}
                    />
                    <div className="absolute bottom-2 right-2 flex gap-2">
                      <button
                        type="button"
                        onClick={() => setZoomImage(proofUrl)}
                        className="px-3 py-1.5 bg-black/80 hover:bg-black text-white text-xs rounded-xl backdrop-blur flex items-center gap-1.5 transition-colors shadow-sm"
                      >
                        <ZoomIn className="w-3.5 h-3.5" />
                        Perbesar
                      </button>
                      <a
                        href={proofUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="px-3 py-1.5 bg-red-900 hover:bg-red-800 text-white text-xs rounded-xl flex items-center gap-1.5 transition-colors shadow-sm"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Buka Tab Baru
                      </a>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Notes (Cleaned without proof tag) */}
            {(() => {
              const cleanNotes = (deliveryOrder.notes || "")
                .replace(/\[BUKTI_KIRIM\]:\s*[^\s\]\n]+/g, "")
                .replace(/\[FOTO_LOKASI\]:\s*[^\s\]\n]+/g, "")
                .trim();
              if (!cleanNotes) return null;
              return (
                <div className="glass-card p-4">
                  <h3 className="font-semibold text-stone-100 mb-2">Catatan</h3>
                  <p className="text-sm text-stone-400 whitespace-pre-wrap">{cleanNotes}</p>
                </div>
              );
            })()}

            {/* Created By */}
            <div className="text-center text-sm text-stone-400">
              Dibuat oleh: <span className="font-semibold">{deliveryOrder.createdBy.name}</span>
            </div>
          </div>
        ) : loadError ? (
          <div className="p-12 text-center">
            <p className="text-stone-200 font-medium">{loadError}</p>
            <button
              onClick={() => {
                setIsLoading(true);
                setLoadError(null);
                getDeliveryOrderById(deliveryOrderId!)
                  .then((result) => {
                    if (result.success && result.data) {
                      setDeliveryOrder(result.data as DeliveryOrderDetail);
                    } else {
                      setLoadError(result.error || "Surat jalan tidak ditemukan");
                    }
                  })
                  .catch(() => setLoadError("Gagal memuat surat jalan. Periksa koneksi lalu coba lagi."))
                  .finally(() => setIsLoading(false));
              }}
              className="btn-primary mt-4 min-h-[44px]"
            >
              Coba lagi
            </button>
          </div>
        ) : (
          <div className="p-12 text-center">
            <p className="text-stone-400">Data tidak ditemukan</p>
          </div>
        )}

        {/* Footer */}
        <div className="border-t border-white/10 px-6 py-4 bg-white/5">
          <button onClick={onClose} className="btn-secondary w-full">
            Tutup
          </button>
        </div>
      </div>

      {/* Modal Zoom Foto Bukti */}
      {zoomImage && (
        <div
          className="modal-overlay z-[60]"
          onClick={() => setZoomImage(null)}
        >
          <div
            className="modal-container relative max-w-4xl max-h-[90vh] overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between p-4 border-b border-white/10 bg-white/5">
              <span className="font-semibold text-stone-200 text-sm flex items-center gap-2">
                <Camera className="w-4 h-4 text-green-400" />
                Bukti Pengiriman — {deliveryOrder?.doNumber}
              </span>
              <button
                onClick={() => setZoomImage(null)}
                className="p-1.5 text-stone-400 hover:text-stone-200 hover:bg-white/15 rounded-full transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-2 overflow-auto max-h-[calc(90vh-65px)] flex items-center justify-center bg-black/95">
              <img
                src={zoomImage}
                alt="Foto Bukti Zoom"
                className="max-h-[80vh] w-auto object-contain rounded-xl shadow-lg"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}