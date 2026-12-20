"use client";

import { useState, useRef } from "react";
import ReportLayout from "../_components/ReportLayout";
import ReportDownloadButton from "../_components/ReportDownloadButton";
import DebtsReportContent from "./_components/DebtsReportContent";
import ReportPagination from "../_components/ReportPagination";
import { getDebtsReport } from "@/lib/actions/report.actions";
import type { ReportStoreInfo } from "../_components/report-types";
import { useReactToPrint } from 'react-to-print';

interface CustomerDebt {
  id: string;
  totalDebt: number;
  paidAmount: number;
  remainingDebt: number;
  dueDate: Date | string;
  status: string;
  customer: { name: string; phone: string | null };
  sale: { invoiceNumber: string };
}

interface SupplierDebt {
  id: string;
  totalDebt: number;
  paidAmount: number;
  remainingDebt: number;
  dueDate: Date | string;
  status: string;
  supplier: { name: string; phone: string | null };
  purchase: { invoiceNumber: string };
}

interface DebtSummary {
  totalDebt: number;
  totalPaid: number;
  totalRemaining: number;
  count: number;
}

interface DebtsReportData {
  customerDebts: CustomerDebt[];
  supplierDebts: SupplierDebt[];
  customerDebtSummary: DebtSummary;
  supplierDebtSummary: DebtSummary;
  store?: ReportStoreInfo | null;
  pagination?: {
    page: number;
    limit: number;
    totalCustomerDebts: number;
    totalSupplierDebts: number;
    totalPages: number;
  };
}

export default function DebtsReportPage() {
  const printRef = useRef<HTMLDivElement>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [reportData, setReportData] = useState<DebtsReportData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleGenerateReport = async (page: number = 1) => {
    setIsLoading(true);
    setError(null);
    try {
      const result = await getDebtsReport({ page, limit: 50 });

      if (result.success && result.data) {
        setReportData(result.data as unknown as DebtsReportData);
      } else {
        setError(result.error || "Gagal mengambil data laporan utang");
      }
    } catch (error) {
      console.error(error);
      setError("Terjadi kesalahan saat mengambil data laporan");
    } finally {
      setIsLoading(false);
    }
  };

  const handlePrint = useReactToPrint({
    contentRef: printRef,
    documentTitle: `Laporan-Piutang-Hutang-${new Date().toISOString().split('T')[0]}`,
    pageStyle: `
      @page { size: A4; margin: 10mm; }
      @media print {
        body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      }
    `
  });

  return (
    <ReportLayout
      title="Laporan Piutang & Hutang"
      description="Laporan piutang customer dan hutang supplier"
      onPrint={reportData ? handlePrint : undefined}
      isLoading={isLoading}
    >
      {/* A-027: error generate baru sebelumnya tidak tampil bila data
          lama masih ada (error hanya dirender di cabang kosong) — kini
          muncul peringatan bahwa data di bawah adalah hasil sebelumnya. */}
      {error && reportData && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-200" role="alert">
          {error} — menampilkan data laporan sebelumnya.
        </div>
      )}
      {reportData ? (
        <>
          <div className="mb-4 flex gap-3 justify-end print:hidden">
            <button onClick={() => handleGenerateReport(reportData.pagination?.page ?? 1)} className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-white/[0.06] px-4 py-2 text-sm font-semibold text-stone-100 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50">
              Refresh Data
            </button>
            <ReportDownloadButton
              targetRef={printRef as React.RefObject<HTMLDivElement>}
              filename={`Laporan-Piutang-Hutang-${new Date().toISOString().split('T')[0]}`}
            />
          </div>

          <div ref={printRef}>
            <DebtsReportContent data={reportData} />
          </div>
          <ReportPagination
            pagination={
              reportData.pagination
                ? {
                    page: reportData.pagination.page,
                    pageSize: reportData.pagination.limit,
                    total: Math.max(
                      reportData.pagination.totalCustomerDebts,
                      reportData.pagination.totalSupplierDebts
                    ),
                    totalPages: reportData.pagination.totalPages,
                  }
                : undefined
            }
            shown={Math.max(
              reportData.customerDebts.length,
              reportData.supplierDebts.length
            )}
            label="baris piutang/hutang"
            disabled={isLoading}
            onPageChange={(page) => handleGenerateReport(page)}
          />
        </>
      ) : (
        <div className="text-center py-12">
          <p className="text-stone-400 mb-4">Klik tombol di bawah untuk generate laporan</p>
          <button onClick={() => handleGenerateReport(1)} className="inline-flex items-center gap-2 rounded-lg bg-[#7F1D1D] px-4 py-2 text-sm font-semibold text-white hover:bg-[#991B1B] disabled:cursor-not-allowed disabled:opacity-50">
            Generate Laporan
          </button>
          {error && (
            <p className="mt-4 text-sm text-[#E5484D]">{error}</p>
          )}
        </div>
      )}
    </ReportLayout>
  );
}