"use client";

import { useState, useRef } from "react";
import ReportLayout from "../_components/ReportLayout";
import DateRangeFilter from "../_components/DateRangeFilter";
import ReportDownloadButton from "../_components/ReportDownloadButton";
import SalesReportContent from "./_components/SalesReportContent";
import ReportPagination from "../_components/ReportPagination";
import type { ReportPaginationInfo } from "@/lib/pure/report-dashboard-definitions";
import { getSalesReport } from "@/lib/actions/report.actions";
import type { ReportStoreInfo } from "../_components/report-types";
import { startOfMonth, endOfMonth, format } from "date-fns";
import { useReactToPrint } from 'react-to-print';
// Import types from SalesReportContent
interface SaleData {
    id: string;
    invoiceNumber: string;
    saleDate: Date | string;
    grandTotal: number | string;
    paymentMethod: string;
    customer: { name: string } | null;
    cashier: { name: string } | null;
}

interface SalesSummary {
    totalTransactions: number;
    totalRevenue: number;
    totalDiscount: number;
    totalTax: number;
    paymentMethods: Record<string, number>;
}

interface SalesReportData {
    sales: SaleData[];
    summary: SalesSummary;
    store?: ReportStoreInfo | null;
    pagination?: ReportPaginationInfo;
}

export default function SalesReportPage() {
    const printRef = useRef<HTMLDivElement>(null);
    const [isLoading, setIsLoading] = useState(false);
    const [reportData, setReportData] = useState<SalesReportData | null>(null);
    const [error, setError] = useState<string | null>(null);

    const today = new Date();
    const [dateFrom, setDateFrom] = useState(format(startOfMonth(today), "yyyy-MM-dd"));
    const [dateTo, setDateTo] = useState(format(endOfMonth(today), "yyyy-MM-dd"));

    const handleGenerateReport = async (page: number = 1) => {
        setIsLoading(true);
        setError(null);
        try {
            const result = await getSalesReport({
                dateFrom: new Date(dateFrom),
                dateTo: new Date(dateTo),
                page,
                limit: 50,
            });

            if (result.success && result.data) {
                setReportData(result.data as unknown as SalesReportData);
            } else {
                setError(result.error || "Gagal mengambil data laporan penjualan");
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
        documentTitle: `Laporan-Penjualan-${dateFrom}-${dateTo}`,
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
            title="Laporan Penjualan"
            description="Laporan transaksi penjualan berdasarkan periode"
            filters={
                <DateRangeFilter
                    dateFrom={dateFrom}
                    dateTo={dateTo}
                    onDateFromChange={setDateFrom}
                    onDateToChange={setDateTo}
                    onApply={() => handleGenerateReport(1)}
                />
            }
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
                    {/* Download Button */}
                    <div className="mb-4 flex justify-end print:hidden">
                        <ReportDownloadButton
                            targetRef={printRef as React.RefObject<HTMLDivElement>}
                            filename={`Laporan-Penjualan-${dateFrom}-${dateTo}`}
                        />
                    </div>

                    {/* Report Content */}
                    <div ref={printRef}>
                        <SalesReportContent data={reportData} dateFrom={dateFrom} dateTo={dateTo} />
                    </div>
                    <ReportPagination
                        pagination={reportData.pagination}
                        shown={reportData.sales.length}
                        label="transaksi"
                        disabled={isLoading}
                        onPageChange={(page) => handleGenerateReport(page)}
                    />
                </>
            ) : (
                <div className="text-center py-12">
                    <p className="text-stone-400">Pilih periode dan klik Tampilkan untuk generate laporan</p>
                    {error && (
                        <p className="mt-4 text-sm text-[#E5484D]">{error}</p>
                    )}
                </div>
            )}
        </ReportLayout>
    );
}