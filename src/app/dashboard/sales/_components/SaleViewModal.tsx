"use client";

import { useState, useEffect, useCallback } from "react";
import { Eye, X, User, Calendar, CreditCard } from "lucide-react";
import { getSaleById } from "@/lib/actions/sale.actions";
import { getStoreSetting } from "@/lib/actions/store-setting.actions"; // Import ini
import { SaleStatusBadge } from "./SaleStatusBadge";
import { PaymentMethodBadge } from "./PaymentMethodBadge";
import { format } from "date-fns";
import { id as localeId } from "date-fns/locale";
import { SaleStatus, PaymentMethod } from "@prisma/client";
import { StoreSetting } from "@/types/settings";
import { useModalChrome } from "@/components/ui/useModalChrome"; // Pastikan tipe ini ada


interface SaleItem {
    id: string;
    quantity: number;
    unitPrice: number;
    discount: number;
    subtotal: number;
    product: {
        id: string;
        code: string;
        name: string;
    };
    unit: {
        id: string;
        name: string;
        symbol: string | null;
    };
}

interface SaleDetail {
    id: string;
    invoiceNumber: string;
    saleDate: Date;
    status: SaleStatus;
    paymentMethod: PaymentMethod;
    totalAmount: number;
    discount: number;
    tax: number;
    grandTotal: number;
    paidAmount: number;
    changeAmount: number;
    notes: string | null;
    customer: {
        name: string;
        phone: string | null;
        address?: string | null; // Ditambahkan opsional agar bisa dipakai di print
    } | null;
    cashier: {
        name: string;
    };
    // PKG-K (23 Nov 2026): salesman yang menangani penjualan ini.
    salesman?: {
        id: string;
        name: string;
    } | null;
    saleItems: SaleItem[];
    customerDebt?: {
        totalDebt: number;
        paidAmount: number;
        remainingDebt: number;
        status: string;
    } | null;
}

interface SaleViewModalProps {
    saleId: string;
}

export function SaleViewModal({ saleId }: SaleViewModalProps) {
    const [isOpen, setIsOpen] = useState(false);
    const modalRef = useModalChrome(() => setIsOpen(false), isOpen);
    const [loading, setLoading] = useState(false);
    const [sale, setSale] = useState<SaleDetail | null>(null);
    const [, setStoreSetting] = useState<StoreSetting | null>(null); // State untuk setting toko
    const [error, setError] = useState("");

    const loadData = useCallback(async () => {
        setLoading(true);
        setError("");
        try {
            // Ambil data sale dan setting toko secara paralel
            const [saleResult, settingResult] = await Promise.all([
                getSaleById(saleId),
                getStoreSetting()
            ]);

            if (saleResult.success && saleResult.data) {
                setSale(saleResult.data as unknown as SaleDetail);
            } else {
                setError(saleResult.error || "Gagal memuat data penjualan");
            }

            if (settingResult.success && settingResult.data) {
                setStoreSetting(settingResult.data as StoreSetting);
            }

        } catch (err) {
            console.error(err);
            setError("Gagal memuat detail penjualan");
        } finally {
            setLoading(false);
        }
    }, [saleId]);

    useEffect(() => {
        if (isOpen) {
            loadData();
        }
    }, [isOpen, loadData]);


    return (
        <>
            <button
                onClick={() => setIsOpen(true)}
                className="btn-icon-info"
                aria-label="Lihat Detail"
                title="Lihat Detail"
            >
                <Eye className="w-4 h-4" />
            </button>

            {isOpen && (
                <div className="modal-overlay" onClick={() => setIsOpen(false)}>
                    <div ref={modalRef} tabIndex={-1} role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} className="modal-container max-w-4xl animate-modal-slide-up">
                        <div className="modal-header bg-red-900">
                            <h2 className="text-xl font-bold text-white flex items-center gap-2">
                                <Eye className="w-5 h-5" />
                                Detail Penjualan
                            </h2>
                            <button
                                onClick={() => setIsOpen(false)}
                                className="text-white hover:bg-white/20 p-2 rounded-full transition-colors"
                            >
                                <X className="w-5 h-5" />
                            </button>
                        </div>
                        {error && (
                            <div className="modal-body" style={{ flex: 1, overflowY: 'auto' }}>
                                <div className="p-4 bg-red-500/10 border border-red-500/30 rounded-xl text-red-400">
                                    {error}
                                </div>
                            </div>
                        )}
                        {loading ? (
                            <div className="modal-body">
                                <div className="flex items-center justify-center py-12">
                                    <div className="spinner-large"></div>
                                </div>
                            </div>
                        ) : sale ? (
                            <div className="modal-body">
                                {/* Header Info (TAMPILAN DI LAYAR - TETAP SAMA) */}
                                <div className="glass-card p-6 mb-6">
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                        <div>
                                            <h3 className="text-2xl font-bold text-stone-200 mb-2">
                                                {sale.invoiceNumber}
                                            </h3>
                                            <div className="flex items-center gap-2 mb-2">
                                                <SaleStatusBadge status={sale.status} />
                                                <PaymentMethodBadge method={sale.paymentMethod} />
                                            </div>
                                            <div className="flex items-center gap-2 text-sm text-stone-400">
                                                <Calendar className="w-4 h-4" />
                                                {format(new Date(sale.saleDate), "dd MMMM yyyy, HH:mm", {
                                                    locale: localeId,
                                                })}
                                            </div>
                                        </div>

                                        <div className="space-y-2">
                                            <div className="flex items-start gap-2">
                                                <User className="w-4 h-4 text-stone-500 mt-1" />
                                                <div>
                                                    <p className="text-[11px] font-medium uppercase tracking-wide text-stone-400">Customer</p>
                                                    <p className="font-semibold text-stone-200">
                                                        {sale.customer?.name || "Customer Umum"}
                                                    </p>
                                                    {sale.customer?.phone && (
                                                        <p className="text-sm text-stone-400">{sale.customer.phone}</p>
                                                    )}
                                                </div>
                                            </div>
                                            <div className="flex items-start gap-2">
                                                <CreditCard className="w-4 h-4 text-stone-500 mt-1" />
                                                <div>
                                                    <p className="text-[11px] font-medium uppercase tracking-wide text-stone-400">Kasir</p>
                                                    <p className="font-semibold text-stone-200">{sale.cashier.name}</p>
                                                </div>
                                            </div>
                                            {/* PKG-K (23 Nov 2026): sales yang menangani penjualan. */}
                                            <div className="flex items-start gap-2">
                                                <User className="w-4 h-4 text-stone-500 mt-1" />
                                                <div>
                                                    <p className="text-[11px] font-medium uppercase tracking-wide text-stone-400">Sales</p>
                                                    <p className="font-semibold text-stone-200">
                                                        {sale.salesman?.name || "-"}
                                                    </p>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                {/* Items Table */}
                                <div className="glass-card p-6 mb-6">
                                    <h3 className="text-lg font-semibold text-stone-200 mb-4">Detail Item</h3>
                                    <div className="overflow-x-auto">
                                        <table className="data-table">
                                            <thead>
                                                <tr>
                                                    <th>No</th>
                                                    <th>Produk</th>
                                                    <th>Satuan</th>
                                                    <th className="text-right">Qty</th>
                                                    <th className="text-right">Harga</th>
                                                    <th className="text-right">Diskon</th>
                                                    <th className="text-right">Subtotal</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {sale.saleItems.map((item: SaleItem, index: number) => (
                                                    <tr key={item.id}>
                                                        <td>{index + 1}</td>
                                                        <td>
                                                            <div>
                                                                <p className="font-medium">{item.product.name}</p>
                                                                <p className="text-xs text-stone-400">{item.product.code}</p>
                                                            </div>
                                                        </td>
                                                        <td>
                                                            <span className="badge badge-info">
                                                                {item.unit.symbol || item.unit.name}
                                                            </span>
                                                        </td>
                                                        <td className="text-right">{item.quantity}</td>
                                                        <td className="text-right">
                                                            Rp {Number(item.unitPrice).toLocaleString("id-ID")}
                                                        </td>
                                                        <td className="text-right">
                                                            Rp {Number(item.discount).toLocaleString("id-ID")}
                                                        </td>
                                                        <td className="text-right font-semibold">
                                                            Rp {Number(item.subtotal).toLocaleString("id-ID")}
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>

                                {/* Payment Summary */}
                                <div className="glass-card p-6">
                                    <div className="space-y-3 max-w-md ml-auto">
                                        <div className="flex justify-between text-sm">
                                            <span className="text-stone-400">Total:</span>
                                            <span className="font-semibold">
                                                Rp {Number(sale.totalAmount).toLocaleString("id-ID")}
                                            </span>
                                        </div>
                                        <div className="flex justify-between text-sm">
                                            <span className="text-stone-400">Diskon:</span>
                                            <span className="font-semibold text-red-300">
                                                - Rp {Number(sale.discount).toLocaleString("id-ID")}
                                            </span>
                                        </div>
                                        <div className="flex justify-between text-sm">
                                            <span className="text-stone-400">Pajak:</span>
                                            <span className="font-semibold">
                                                Rp {Number(sale.tax).toLocaleString("id-ID")}
                                            </span>
                                        </div>
                                        <div className="border-t pt-3 flex justify-between">
                                            <span className="font-bold text-lg">Grand Total:</span>
                                            <span className="font-bold text-xl text-[#E5484D]">
                                                Rp {Number(sale.grandTotal).toLocaleString("id-ID")}
                                            </span>
                                        </div>
                                        <div className="flex justify-between text-sm border-t pt-2">
                                            <span className="text-stone-400">Dibayar:</span>
                                            <span className="font-semibold text-green-400">
                                                Rp {Number(sale.paidAmount).toLocaleString("id-ID")}
                                            </span>
                                        </div>

                                        {sale.customerDebt && sale.customerDebt.remainingDebt > 0 && (
                                            <div className="flex justify-between text-sm bg-yellow-500/10 p-2 rounded">
                                                <span className="text-stone-300 font-medium">Sisa Hutang:</span>
                                                <span className="font-bold text-red-300">
                                                    Rp {Number(sale.customerDebt.remainingDebt).toLocaleString("id-ID")}
                                                </span>
                                            </div>
                                        )}
                                        {sale.changeAmount > 0 && (
                                            <div className="flex justify-between text-sm">
                                                <span className="text-stone-400">Kembalian:</span>
                                                <span className="font-semibold text-green-400">
                                                    Rp {Number(sale.changeAmount).toLocaleString("id-ID")}
                                                </span>
                                            </div>
                                        )}
                                    </div>

                                    {sale.notes && (
                                        <div className="mt-4 pt-4 border-t">
                                            <p className="text-sm text-stone-400">
                                                <span className="font-semibold">Catatan:</span> {sale.notes}
                                            </p>
                                        </div>
                                    )}
                                </div>
                            </div>
                        ) : null}

                        <div className="modal-footer" style={{ position: 'sticky', bottom: 0, zIndex: 10 }}>
                            <button
                                onClick={() => setIsOpen(false)}
                                className="btn-secondary"
                            >
                                Tutup
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}