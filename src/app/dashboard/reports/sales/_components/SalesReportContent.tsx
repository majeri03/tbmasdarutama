import ReportHeader from "../../_components/ReportHeader";
import ReportFooter from "../../_components/ReportFooter";
import ReportSummary, { ReportSectionTitle } from "../../_components/ReportSummary";
import type { ReportStoreInfo } from "../../_components/report-types";
import { formatDateWita } from "../../_components/report-datetime";
import { formatCurrency } from "@/lib/utils/pdf-helpers";
import { ReportRowsNotice } from "../../_components/ReportPagination";
import type { ReportPaginationInfo } from "@/lib/pure/report-dashboard-definitions";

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

interface SalesReportContentProps {
  data: {
    sales: SaleData[];
    summary: SalesSummary;
    store?: ReportStoreInfo | null;
    pagination?: ReportPaginationInfo;
  };
  dateFrom: string;
  dateTo: string;
}

export default function SalesReportContent({ data, dateFrom, dateTo }: SalesReportContentProps) {
  const { sales, summary, store, pagination } = data;
  const rowOffset = pagination ? (pagination.page - 1) * pagination.pageSize : 0;
  // Label periode + tanggal transaksi diformat eksplisit zona WITA
  // (item 139/147): formatDate lama memakai zona lokal runtime.
  const period = `${formatDateWita(dateFrom)} - ${formatDateWita(dateTo)}`;

  return (
    <div id="print-content" className="bg-[#1C1917] print:bg-white p-8 min-h-[297mm] text-stone-100 print:text-[#111111]">
      <ReportHeader
        title="Laporan Penjualan"
        period={period}
        storeName={store?.name}
        storeAddress={store?.address}
        storePhone={store?.phone}
      />

      <ReportSummary
        title="Ringkasan"
        items={[
          { label: "Total Transaksi", value: String(summary.totalTransactions) },
          { label: "Total Pendapatan", value: formatCurrency(summary.totalRevenue) },
          { label: "Total Diskon", value: formatCurrency(summary.totalDiscount) },
          { label: "Total Pajak", value: formatCurrency(summary.totalTax) },
        ]}
      />

      <ReportSummary
        title="Metode Pembayaran"
        items={Object.entries(summary.paymentMethods).map(([method, amount]) => ({
          label: method,
          value: formatCurrency(amount),
        }))}
      />

      <p className="mb-4 text-xs text-stone-400 print:text-gray-600">
        Omzet hanya menghitung penjualan selesai/lunas (COMPLETED).
        Penjualan kredit belum lunas (PENDING), retur (RETURN), dan batal
        (CANCELLED) tidak masuk total — sama seperti dashboard.
      </p>
      <ReportRowsNotice pagination={pagination} shown={sales.length} label="transaksi" />

      {/* Sales Table */}
      <div className="overflow-x-auto">
        <ReportSectionTitle>Detail Transaksi</ReportSectionTitle>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b-2 border-white/40 print:border-[#111111]">
              <th className="px-3 py-2 text-left text-[11px] font-bold uppercase tracking-wider text-stone-100 print:text-[#111111]">No</th>
              <th className="px-3 py-2 text-left text-[11px] font-bold uppercase tracking-wider text-stone-100 print:text-[#111111]">No. Invoice</th>
              <th className="px-3 py-2 text-left text-[11px] font-bold uppercase tracking-wider text-stone-100 print:text-[#111111]">Tanggal</th>
              <th className="px-3 py-2 text-left text-[11px] font-bold uppercase tracking-wider text-stone-100 print:text-[#111111]">Customer</th>
              <th className="px-3 py-2 text-left text-[11px] font-bold uppercase tracking-wider text-stone-100 print:text-[#111111]">Kasir</th>
              <th className="px-3 py-2 text-left text-[11px] font-bold uppercase tracking-wider text-stone-100 print:text-[#111111]">Metode</th>
              <th className="px-3 py-2 text-right text-[11px] font-bold uppercase tracking-wider text-stone-100 print:text-[#111111]">Total</th>
            </tr>
          </thead>
          <tbody>
            {sales.map((sale, index) => (
              <tr key={sale.id} className="border-b border-white/10 print:border-gray-200 even:bg-white/[0.04] print:even:bg-[#FAFAFA]">
                <td className="px-3 py-2">{rowOffset + index + 1}</td>
                <td className="px-3 py-2 font-mono text-xs">{sale.invoiceNumber}</td>
                <td className="px-3 py-2">{formatDateWita(sale.saleDate)}</td>
                <td className="px-3 py-2">{sale.customer?.name || "Walk-in"}</td>
                <td className="px-3 py-2">{sale.cashier?.name}</td>
                <td className="px-3 py-2">{sale.paymentMethod}</td>
                <td className="px-3 py-2 text-right font-semibold tabular-nums">
                  {formatCurrency(Number(sale.grandTotal))}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-white/40 print:border-[#111111] font-bold">
              <td colSpan={6} className="px-3 py-3 text-right">
                TOTAL
              </td>
              <td className="report-total-red px-3 py-3 text-right tabular-nums text-[#E5484D] print:text-red-900">{formatCurrency(summary.totalRevenue)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <ReportFooter storeName={store?.name ?? undefined} />
    </div>
  );
}
