"use client";

import { useState, useEffect } from "react";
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
    const [filteredOrders, setFilteredOrders] = useState<DeliveryOrderData[]>([]);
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
        loadData();
    }, []);

    useEffect(() => {
        filterOrders();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [deliveryOrders, searchQuery, statusFilter, dateFrom, dateTo]);

    const loadData = async () => {
        setIsLoading(true);
        setLoadError(null);
        try {
            const [ordersResult, statsResult] = await Promise.all([
                getAllDeliveryOrders(),
                getDeliveryOrderStatistics(),
            ]);

            if (!ordersResult.success) {
                setLoadError(ordersResult.error || "Gagal memuat surat jalan.");
            }

            if (ordersResult.success && ordersResult.data) {
                setDeliveryOrders(ordersResult.data);
            }

            if (statsResult.success && statsResult.data) {
                setStatistics(statsResult.data);
            }
        } catch (error) {
            console.error("Error loading delivery orders:", error);
            setLoadError("Gagal memuat surat jalan. Periksa koneksi lalu coba lagi.");
        } finally {
            setIsLoading(false);
        }
    };

    const filterOrders = () => {
        let filtered = [...deliveryOrders];

        // Search filter
        if (searchQuery) {
            const query = searchQuery.toLowerCase();
            filtered = filtered.filter(
                (order) =>
                    order.doNumber.toLowerCase().includes(query) ||
                    order.customer.name.toLowerCase().includes(query) ||
                    order.customer.code.toLowerCase().includes(query) ||
                    order.driver?.toLowerCase().includes(query) ||
                    order.vehicle?.toLowerCase().includes(query)
            );
        }

        // Status filter
        if (statusFilter !== "ALL") {
            filtered = filtered.filter((order) => order.status === statusFilter);
        }

        // Date range filter
        if (dateFrom) {
            filtered = filtered.filter(
                (order) =>
                    new Date(order.deliveryDate) >= new Date(dateFrom)
            );
        }

        if (dateTo) {
            // A-007 (perbaikan logika filter sisi klien): "Sampai tanggal"
            // harus mencakup seluruh hari itu — new Date("2026-12-09")
            // = pukul 00:00, jadi DO di tanggal itu ikut terbuang.
            // Pola yang sama sudah benar di CashClient (akhir hari).
            const endOfDay = new Date(`${dateTo}T23:59:59.999`);
            filtered = filtered.filter(
                (order) =>
                    new Date(order.deliveryDate) <= endOfDay
            );
        }

        setFilteredOrders(filtered);
    };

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
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Cari surat jalan..."
                            className="input-field pl-10"
                        />
                    </div>

                    {/* Status Filter */}
                    <div className="relative">
                        <Filter className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-stone-400" />
                        <select
                            value={statusFilter}
                            onChange={(e) => setStatusFilter(e.target.value as DeliveryStatus | "ALL")}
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
                            onChange={(e) => setDateFrom(e.target.value)}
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
                            onChange={(e) => setDateTo(e.target.value)}
                            className="input-field pl-10"
                            placeholder="Sampai tanggal"
                        />
                    </div>
                </div>

                {/* Filter Info & Clear */}
                {(searchQuery || statusFilter !== "ALL" || dateFrom || dateTo) && (
                    <div className="mt-3 flex items-center justify-between">
                        <p className="text-sm text-stone-400">
                            Menampilkan {filteredOrders.length} dari {deliveryOrders.length} surat jalan
                            {deliveryOrders.length >= 50 && " (50 terbaru — persempit dengan filter tanggal untuk mencari yang lebih lama)"}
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
                deliveryOrders={filteredOrders}
                onView={handleView}
                onUpdateStatus={handleUpdateStatus}
                onEdit={handleEdit}
                onDelete={handleDelete}
                onPrint={handlePrint}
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