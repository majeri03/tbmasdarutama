"use client";

import { useToast, Toast } from "@/components/ui/toast";
import { useState, useCallback, useEffect } from "react";
import { Search } from "lucide-react";
import { ListPager } from "@/components/ListPager";
import { SupplierDebtStats } from "./SupplierDebtStats";
import { SupplierDebtTable } from "./SupplierDebtTable";
import { PaymentModal } from "./PaymentModal";
import { DebtDetailModal } from "./DebtDetailModal";
import { DeleteDebtDialog } from "./DeleteDebtDialog";
import { SupplierDebtData } from "@/types/supplier-debt";
import { DebtStatus } from "@prisma/client";
import {
  getAllSupplierDebts,
  getSupplierDebtStatistics,
  updateOverdueSupplierDebts,
} from "@/lib/actions/supplier-debt.actions";

export function SupplierDebtClient() {
  const [debts, setDebts] = useState<SupplierDebtData[]>([]);
  const [stats, setStats] = useState({
    activeDebts: 0,
    overdueCount: 0,
    paidThisMonth: 0,
    totalActive: 0,
  });
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const { toast, showToast, hideToast } = useToast();

  // Filters
  const [search, setSearch] = useState("");
  // Pager server: daftar tidak lagi terpotong 50 baris pertama.
  const PAGE_SIZE = 20;
  const [page, setPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [selectedStatus, setSelectedStatus] = useState<DebtStatus | "">("");

  // Modals
  const [isPaymentOpen, setIsPaymentOpen] = useState(false);
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [selectedDebt, setSelectedDebt] = useState<SupplierDebtData | null>(
    null
  );

  // Load data
  const loadData = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      // Update overdue status first
      await updateOverdueSupplierDebts();

      const [debtsResult, statsResult] = await Promise.all([
        getAllSupplierDebts({
          search: search || undefined,
          status: selectedStatus || undefined,
          page,
          limit: PAGE_SIZE,
        }),
        getSupplierDebtStatistics(),
      ]);

      if (!debtsResult.success) {
        setLoadError(debtsResult.error || "Gagal memuat data. Periksa koneksi lalu coba lagi.");
      }

      if (debtsResult.success && debtsResult.data) {
        setDebts(debtsResult.data);
      }

      if (debtsResult.success && debtsResult.pagination) {
        setTotalCount(debtsResult.pagination.total);
        setTotalPages(Math.max(1, debtsResult.pagination.totalPages));
        if (page > debtsResult.pagination.totalPages && debtsResult.pagination.totalPages > 0) {
          setPage(debtsResult.pagination.totalPages);
        }
      }

      if (statsResult.success && statsResult.data) {
        setStats(statsResult.data);
      }
    } catch (error) {
      console.error("Error loading data:", error);
      // B-010: sebelumnya gagal muat hanya masuk console — tabel kosong
      // tampil seolah tidak ada utang, padahal datanya gagal dimuat.
      setLoadError("Gagal memuat data. Periksa koneksi lalu coba lagi.");
    } finally {
      setIsLoading(false);
    }
  }, [search, selectedStatus, page]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Handlers
  const handleView = (debt: SupplierDebtData) => {
    setSelectedDebt(debt);
    setIsDetailOpen(true);
  };

  const handlePay = (debt: SupplierDebtData) => {
    setSelectedDebt(debt);
    setIsPaymentOpen(true);
  };

  const handleDelete = (debt: SupplierDebtData) => {
    setSelectedDebt(debt);
    setIsDeleteOpen(true);
  };

  const handleSuccess = () => {
    loadData();
    setSelectedDebt(null);
  };

  const handleClosePayment = () => {
    setIsPaymentOpen(false);
    setSelectedDebt(null);
  };

  const handleCloseDetail = () => {
    setIsDetailOpen(false);
    setSelectedDebt(null);
  };

  const handleCloseDelete = () => {
    setIsDeleteOpen(false);
    setSelectedDebt(null);
  };

  return (
    <div className="space-y-6">
      {/* Stats */}
      <SupplierDebtStats stats={stats} />

      {/* Filters */}
      <div className="glass-card p-4">
        <div className="flex flex-col md:flex-row gap-4">
          {/* Search */}
          <div className="flex-1 relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-stone-400" />
            <input
              type="text"
              placeholder="Cari supplier, no. utang, atau PO number..."
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              className="input-field pl-10"
            />
          </div>

          {/* Status Filter */}
          <select
            value={selectedStatus}
            onChange={(e) => { setSelectedStatus(e.target.value as DebtStatus | ""); setPage(1); }}
            className="input-field w-full md:w-48"
          >
            <option value="">Semua Status</option>
            <option value="UNPAID">Belum Bayar</option>
            <option value="PARTIAL">Cicilan</option>
            <option value="PAID">Lunas</option>
            <option value="OVERDUE">Jatuh Tempo</option>
          </select>
        </div>
      </div>

      {/* Table */}
      {isLoading ? (
        <div className="glass-card p-12 text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-[#E5484D] mx-auto"></div>
          <p className="mt-4 text-stone-400">Memuat data...</p>
        </div>
      ) : loadError ? (
        <div className="glass-card p-8 text-center">
          <p className="text-stone-200 font-medium">{loadError}</p>
          <button onClick={loadData} className="btn-primary mt-4">
            Coba lagi
          </button>
        </div>
      ) : (
        <>
          <SupplierDebtTable
            debts={debts}
            onView={handleView}
            onPay={handlePay}
            onDelete={handleDelete}
          />
          <ListPager
            page={page}
            totalPages={totalPages}
            total={totalCount}
            pageSize={PAGE_SIZE}
            label="utang"
            disabled={isLoading}
            onPageChange={setPage}
          />
        </>
      )}

      {/* Modals */}
      <PaymentModal
        isOpen={isPaymentOpen}
        onClose={handleClosePayment}
        onSuccess={handleSuccess}
        debt={selectedDebt}
        notify={showToast}
      />

      <DebtDetailModal
        isOpen={isDetailOpen}
        onClose={handleCloseDetail}
        debtId={selectedDebt?.id || null}
      />

      <DeleteDebtDialog
        isOpen={isDeleteOpen}
        onClose={handleCloseDelete}
        onSuccess={handleSuccess}
        debt={selectedDebt}
        notify={showToast}
      />
      {/* Toast — B-003/A-005: toast modal (notify) dirender di sini */}
      {toast && (
        <Toast message={toast.message} type={toast.type} onClose={hideToast} />
      )}
    </div>
  );
}