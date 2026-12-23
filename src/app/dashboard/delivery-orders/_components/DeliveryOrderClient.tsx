"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { Search, Plus, Filter, Calendar } from "lucide-react";
import { DeliveryStatus } from "@prisma/client";
import { DeliveryOrderData } from "@/types/delivery-order";
import { getAllDeliveryOrders, getDeliveryOrderStatistics } from "@/lib/actions/delivery-order.actions";
import { DeliveryOrderStats } from "./DeliveryOrderStats";
import { DeliveryOrderTable } from "./DeliveryOrderTable";
import { DeliveryOrderFormModal } from "./DeliveryOrderFormModal";
import { DeliveryOrderDetailModal } from "./DeliveryOrderDetailModal";
import { ReceiveDeliveryModal } from "./ReceiveDeliveryModal";
import { EditDeliveryOrderModal } from "./EditDeliveryOrderModal";
import { DeleteDeliveryDialog } from "./DeleteDeliveryDialog";
import { printDeliveryOrder } from "@/lib/utils/delivery-order-generator";
import { useToast, Toast } from "@/components/ui/toast";
import { ListPager } from "@/components/ListPager";
interface DeliveryOrderClientProps {
    // Izin dari server component (page.tsx) — hanya untuk menyembunyikan
    // tombol/opsi yang memang ditolak server, bukan gerbang keamanan.
    canEditDeliveryOrder: boolean;
    canDeleteDeliveryOrder: boolean;
    canConfirmDeliveryOrder: boolean;
    canCancelDeliveryOrder: boolean;
    canDeleteDeliveryPhoto: boolean;
}

export function DeliveryOrderClient({
    canEditDeliveryOrder,
    canDeleteDeliveryOrder,
    canConfirmDeliveryOrder,
    canCancelDeliveryOrder,
    canDeleteDeliveryPhoto,
}: DeliveryOrderClientProps) {
    const [deliveryOrders, setDeliveryOrders] = useState<DeliveryOrderData[]>([]);
    const [statistics, setStatistics] = useState({
        totalDeliveries: 0,
        inTransit: 0,
        deliveredToday: 0,
        pendingCount: 0,
    });

    const [isLoading, setIsLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [searchQuery, setSearchQuery] = useState("");
    const [statusFilter, setStatusFilter] = useState<DeliveryStatus | "ALL">("ALL");
    const [dateFrom, setDateFrom] = useState("");
    const [dateTo, setDateTo] = useState("");
    // Pager server: daftar tidak lagi terpotong 50 baris pertama;
    // pencarian/filter dikirim ke server.
    const PAGE_SIZE = 20;
    const [page, setPage] = useState(1);
    const [totalCount, setTotalCount] = useState(0);
    const [totalPages, setTotalPages] = useState(1);
    const firstLoadRef = useRef(true);

    // Modal states
    const [isFormModalOpen, setIsFormModalOpen] = useState(false);
    const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
    const [isReceiveModalOpen, setIsReceiveModalOpen] = useState(false);
    const [isEditModalOpen, setIsEditModalOpen] = useState(false);
    const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
    const [selectedOrder, setSelectedOrder] = useState<DeliveryOrderData | null>(null);
    const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
    const { toast, showToast, hideToast } = useToast();
    // Prefill pencarian dari URL (?search=DO-...) — dipakai saat ketuk
    // notifikasi pengiriman (pusat notifikasi mengarah ke sini dengan nomor DO).
    useEffect(() => {
        const q = new URLSearchParams(window.location.search).get("search");
        if (q) setSearchQuery(q);
    }, []);

    const loadData = useCallback(async () => {
        // Spinner penuh hanya muatan pertama; sesudah itu daftar lama
        // tetap tampil supaya kolom pencarian tidak kehilangan fokus.
        if (firstLoadRef.current) setIsLoading(true);
        setLoadError(null);
        try {
            const [ordersResult, statsResult] = await Promise.all([
                getAllDeliveryOrders({
                    search: searchQuery.trim() || undefined,
                    status: statusFilter === "ALL" ? undefined : statusFilter,
                    dateFrom: dateFrom ? new Date(dateFrom) : undefined,
                    dateTo: dateTo ? new Date(dateTo) : undefined,
                    page,
                    limit: PAGE_SIZE,
                }),
                getDeliveryOrderStatistics(),
            ]);

            if (!ordersResult.success) {
                setLoadError(ordersResult.error || "Gagal memuat surat jalan.");
            }

            if (ordersResult.success && ordersResult.data) {
                setDeliveryOrders(ordersResult.data);
            }
            if (ordersResult.success && ordersResult.pagination) {
                setTotalCount(ordersResult.pagination.total);
                setTotalPages(Math.max(1, ordersResult.pagination.totalPages));
                if (page > ordersResult.pagination.totalPages && ordersResult.pagination.totalPages > 0) {
                    setPage(ordersResult.pagination.totalPages);
                }
            }

            if (statsResult.success && statsResult.data) {
                setStatistics(statsResult.data);
            }
        } catch (error) {
            console.error("Error loading delivery orders:", error);
            setLoadError("Gagal memuat surat jalan. Periksa koneksi lalu coba lagi.");
        } finally {
            firstLoadRef.current = false;
            setIsLoading(false);
        }
    }, [searchQuery, statusFilter, dateFrom, dateTo, page]);

    // Muat ulang saat filter/halaman berubah (pencarian di-debounce).
    useEffect(() => {
        const timer = setTimeout(loadData, 300);
        return () => clearTimeout(timer);
    }, [loadData]);

    const handleView = (order: DeliveryOrderData) => {
        setSelectedOrderId(order.id);
        setIsDetailModalOpen(true);
    };

    const handleUpdateStatus = (order: DeliveryOrderData) => {
        setSelectedOrder(order);
        setIsReceiveModalOpen(true);
    };

    const handleEdit = (order: DeliveryOrderData) => {
        setSelectedOrder(order);
        setIsEditModalOpen(true);
    };

    const handleDelete = (order: DeliveryOrderData) => {
        setSelectedOrder(order);
        setIsDeleteDialogOpen(true);
    };

    const handlePrint = (order: DeliveryOrderData) => {
        printDeliveryOrder(order).then((ok) => {
            if (!ok) showToast("Gagal mencetak surat jalan.", "error");
        });
    };

    const handleSuccess = () => {
        loadData();
        showToast("Data berhasil diperbarui", "success");
    };

    const clearFilters = () => {
        setSearchQuery("");
        setStatusFilter("ALL");
        setDateFrom("");
        setDateTo("");
        setPage(1);
    };

    if (isLoading) {
        return (
            <div className="flex items-center justify-center min-h-[50vh]">
                <div className="text-center">
                    <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-[#E5484D] mx-auto"></div>
                    <p className="mt-4 text-stone-400">Memuat data...</p>
                </div>
            </div>
        );
    }

    if (loadError) {
        return (
            <div className="space-y-6">
                <div>
                    <h1 className="text-2xl font-semibold tracking-tight text-stone-100">Surat Jalan</h1>
                    <p className="text-stone-400 mt-1">Kelola surat jalan dan tracking pengiriman</p>
                </div>
                <div className="glass-card p-8 text-center">
                    <p className="text-stone-200 font-medium">{loadError}</p>
                    <button onClick={loadData} className="btn-primary mt-4 min-h-[44px]">
                        Coba lagi
                    </button>
                </div>
            </div>
        );
    }

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex items-center justify-between">
                <div>
                    <h1 className="text-2xl font-semibold tracking-tight text-stone-100">Surat Jalan</h1>
                    <p className="text-stone-400 mt-1">
                        Kelola surat jalan dan tracking pengiriman
                    </p>
                </div>
                <button
                    onClick={() => setIsFormModalOpen(true)}
                    className="btn-primary flex items-center gap-2"
                >
                    <Plus className="w-4 h-4" />
                    Buat Surat Jalan
                </button>
            </div>

            {/* Statistics */}
            <DeliveryOrderStats stats={statistics} />

            {/* Filters */}
            <div className="glass-card p-4">
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                    {/* Search */}
                    <div className="relative">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-stone-400" />
                        <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => { setSearchQuery(e.target.value); setPage(1); }}
                            placeholder="Cari surat jalan..."
                            className="input-field pl-10"
                        />
                    </div>

                    {/* Status Filter */}
                    <div className="relative">
                        <Filter className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-stone-400" />
                        <select
                            value={statusFilter}
                            onChange={(e) => { setStatusFilter(e.target.value as DeliveryStatus | "ALL"); setPage(1); }}
                            className="input-field pl-10"
                        >
                            <option value="ALL">Semua Status</option>
                            <option value="PENDING">Menunggu</option>
                            <option value="IN_TRANSIT">Dalam Pengiriman</option>
                            <option value="DELIVERED">Terkirim</option>
                            <option value="CANCELLED">Dibatalkan</option>
                        </select>
                    </div>

                    {/* Date From */}
                    <div className="relative">
                        <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-stone-400" />
                        <input
                            type="date"
                            value={dateFrom}
                            onChange={(e) => { setDateFrom(e.target.value); setPage(1); }}
                            className="input-field pl-10"
                            placeholder="Dari tanggal"
                        />
                    </div>

                    {/* Date To */}
                    <div className="relative">
                        <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-stone-400" />
                        <input
                            type="date"
                            value={dateTo}
                            onChange={(e) => { setDateTo(e.target.value); setPage(1); }}
                            className="input-field pl-10"
                            placeholder="Sampai tanggal"
                        />
                    </div>
                </div>

                {/* Filter Info & Clear */}
                {(searchQuery || statusFilter !== "ALL" || dateFrom || dateTo) && (
                    <div className="mt-3 flex items-center justify-between">
                        <p className="text-sm text-stone-400">
                            {totalCount} surat jalan cocok dengan filter
                        </p>
                        <button
                            onClick={clearFilters}
                            className="text-sm text-[#E5484D] hover:text-[#E5484D] font-medium"
                        >
                            Reset Filter
                        </button>
                    </div>
                )}
            </div>

            {/* Table */}
            <DeliveryOrderTable
                canEditDeliveryOrder={canEditDeliveryOrder}
                canDeleteDeliveryOrder={canDeleteDeliveryOrder}
                deliveryOrders={deliveryOrders}
                onView={handleView}
                onUpdateStatus={handleUpdateStatus}
                onEdit={handleEdit}
                onDelete={handleDelete}
                onPrint={handlePrint}
            />
            <ListPager
                page={page}
                totalPages={totalPages}
                total={totalCount}
                pageSize={PAGE_SIZE}
                label="surat jalan"
                disabled={isLoading}
                onPageChange={setPage}
            />

            {/* Modals */}
            <DeliveryOrderFormModal
                isOpen={isFormModalOpen}
                onClose={() => setIsFormModalOpen(false)}
                onSuccess={handleSuccess}
            />

            <DeliveryOrderDetailModal
                isOpen={isDetailModalOpen}
                onClose={() => {
                    setIsDetailModalOpen(false);
                    setSelectedOrderId(null);
                }}
                deliveryOrderId={selectedOrderId}
                notify={showToast}
            />

            <ReceiveDeliveryModal
                isOpen={isReceiveModalOpen}
                onClose={() => {
                    setIsReceiveModalOpen(false);
                    setSelectedOrder(null);
                }}
                onSuccess={handleSuccess}
                deliveryOrder={selectedOrder}
                canConfirmDeliveryOrder={canConfirmDeliveryOrder}
                canCancelDeliveryOrder={canCancelDeliveryOrder}
                canDeleteDeliveryPhoto={canDeleteDeliveryPhoto}
                // FIX WS-H (item 118/120): oper showToast client supaya
                // toast dari dalam modal benar-benar tampil (useToast()
                // lokal di modal tidak dirender).
                notify={showToast}
            />

            <EditDeliveryOrderModal
                isOpen={isEditModalOpen}
                onClose={() => {
                    setIsEditModalOpen(false);
                    setSelectedOrder(null);
                }}
                onSuccess={handleSuccess}
                deliveryOrder={selectedOrder}
                notify={showToast}
            />

            <DeleteDeliveryDialog
                isOpen={isDeleteDialogOpen}
                onClose={() => {
                    setIsDeleteDialogOpen(false);
                    setSelectedOrder(null);
                }}
                onSuccess={handleSuccess}
                deliveryOrder={selectedOrder}
                notify={showToast}
            />
            {toast && (
                <Toast
                    message={toast.message}
                    type={toast.type}
                    onClose={hideToast}
                />
            )}
        </div>
    );
}