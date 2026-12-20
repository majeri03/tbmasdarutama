"use client";

import { useState, useRef } from "react";
import ReportLayout from "../_components/ReportLayout";
import ReportDownloadButton from "../_components/ReportDownloadButton";
import InventoryReportContent from "./_components/InventoryReportContent";
import ReportPagination from "../_components/ReportPagination";
import type { ReportPaginationInfo } from "@/lib/pure/report-dashboard-definitions";
import { getInventoryReport } from "@/lib/actions/report.actions";
import type { ReportStoreInfo } from "../_components/report-types";
import { useReactToPrint } from 'react-to-print';

// Tambah setelah import
interface ProductData {
    id: string;
    code: string;
    name: string;
    currentStock: number;
    minStock: number;
    category: { name: string } | null;
    subCategory: { name: string } | null;
    supplier: { name: string } | null;
    productUnits: Array<{
        buyPrice: number;
        sellPrice: number;
        unit: { name: string };
    }>;
}

interface InventorySummary {
    totalProducts: number;
    totalStockValue: number;
    lowStockProducts: number;
    outOfStockProducts: number;
    categoriesBreakdown: Record<string, number>;
}

interface InventoryReportData {
    products: ProductData[];
    summary: InventorySummary;
    store?: ReportStoreInfo | null;
    pagination?: ReportPaginationInfo;
}

export default function InventoryReportPage() {
    const printRef = useRef<HTMLDivElement>(null);
    const [isLoading, setIsLoading] = useState(false);
    const [reportData, setReportData] = useState<InventoryReportData | null>(null);
    const [error, setError] = useState<string | null>(null);

    const handleGenerateReport = async (page: number = 1) => {
        setIsLoading(true);
        setError(null);
        try {
            const result = await getInventoryReport({ page, limit: 50 });

            if (result.success && result.data) {
                setReportData(result.data as unknown as InventoryReportData);
            } else {
                setError(result.error || "Gagal mengambil data laporan inventory");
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
        documentTitle: `Laporan-Inventory-${new Date().toISOString().split('T')[0]}`,
        pageStyle: `
    @page {
      size: A4;
      margin: 10mm;
    }
    @media print {
      body {
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
    }
  `
    });

    return (
        <ReportLayout
            title="Laporan Stok Inventory"
            description="Laporan stok produk dan nilai inventory"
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
                            filename={`Laporan-Inventory-${new Date().toISOString().split('T')[0]}`}
                        />
                    </div>

                    <div ref={printRef}>
                        <InventoryReportContent data={reportData} />
                    </div>
                    <ReportPagination
                        pagination={reportData.pagination}
                        shown={reportData.products.length}
                        label="produk"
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