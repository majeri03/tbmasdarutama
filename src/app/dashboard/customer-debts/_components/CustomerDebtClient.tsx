"use client";

import { useToast, Toast } from "@/components/ui/toast";
import { useState, useCallback, useEffect } from "react";
import { Search } from "lucide-react";
import { ListPager } from "@/components/ListPager";
import { CustomerDebtStats } from "./CustomerDebtStats";
import { CustomerDebtTable } from "./CustomerDebtTable";
import { PaymentModal } from "./PaymentModal";
import { DebtDetailModal } from "./DebtDetailModal";
import { DeleteDebtDialog } from "./DeleteDebtDialog";
import { CustomerDebtData } from "@/types/customer-debt";
import { DebtStatus } from "@prisma/client";
import {
  getAllCustomerDebts,
  getCustomerDebtStatistics,
  updateOverdueDebts,
} from "@/lib/actions/customer-debt.actions";

interface CustomerDebtClientProps {
  // Izin dari server component (page.tsx) — hanya untuk menyembunyikan
  // tombol hapus yang memang ditolak server untuk KASIR.
  canDeleteCustomerDebt: boolean;
}

export function CustomerDebtClient({ canDeleteCustomerDebt }: CustomerDebtClientProps) {
  const [debts, setDebts] = useState<CustomerDebtData[]>([]);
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
  const [selectedDebt, setSelectedDebt] = useState<CustomerDebtData | null>(
    null
  );

  // Load data
  const loadData = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      // Update overdue status first
      await updateOverdueDebts();

      const [debtsResult, statsResult] = await Promise.all([
        getAllCustomerDebts({
          search: search || undefined,
          status: selectedStatus || undefined,
          page,
          limit: PAGE_SIZE,
        }),
        getCustomerDebtStatistics(),
      ]);

      if (!debtsResult.success) {
        setLoadError(debtsResult.error || "Gagal memuat data. Periksa koneksi lalu coba lagi.");
      }

      if (debtsResult.success && debtsResult.data) {
        const mappedDebts = debtsResult.data.map(debt => ({
          ...debt,
          payments: debt.payments.map(payment => ({
            ...payment,
            createdBy: payment.adminId,
          })),
        }));
        setDebts(mappedDebts);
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
      // tampil seolah tidak ada piutang, padahal datanya gagal dimuat.
      setLoadError("Gagal memuat data. Periksa koneksi lalu coba lagi.");
    } finally {
      setIsLoading(false);
    }
  }, [search, selectedStatus, page]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Handlers
  const handleView = (debt: CustomerDebtData) => {
    setSelectedDebt(debt);
    setIsDetailOpen(true);
  };

  const handlePay = (debt: CustomerDebtData) => {
    setSelectedDebt(debt);
    setIsPaymentOpen(true);
  };

  const handleDelete = (debt: CustomerDebtData) => {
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
      <CustomerDebtStats stats={stats} />

      {/* Filters */}
      <div className="glass-card p-4">
        <div className="flex flex-col md:flex-row gap-4">
          {/* Search */}
          <div className="flex-1 relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-stone-400" />
            <input
              type="text"
              placeholder="Cari customer, no. piutang, atau invoice..."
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
        <CustomerDebtTable
          debts={debts}
          onView={handleView}
          onPay={handlePay}
          onDelete={handleDelete}
          canDeleteCustomerDebt={canDeleteCustomerDebt}
        />
      )}

      {/* Pager piutang: halaman berikutnya tidak terpotong diam-diam. */}
      {!isLoading && !loadError ? (
        <ListPager
          page={page}
          totalPages={totalPages}
          total={totalCount}
          pageSize={PAGE_SIZE}
          label="piutang"
          disabled={isLoading}
          onPageChange={setPage}
        />
      ) : null}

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

      {canDeleteCustomerDebt && (
      <DeleteDebtDialog
        isOpen={isDeleteOpen}
        onClose={handleCloseDelete}
        onSuccess={handleSuccess}
        debt={selectedDebt}
        notify={showToast}
      />
      )}
      {/* Toast — B-003/A-005: toast modal (notify) dirender di sini */}
      {toast && (
        <Toast message={toast.message} type={toast.type} onClose={hideToast} />
      )}
    </div>
  );
}