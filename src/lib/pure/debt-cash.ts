/**
 * Pemetaan kas pembayaran utang MURNI (round 2, P1) — tanpa I/O.
 * Dipindahkan dari `recordDebtPaymentCash` di
 * `src/lib/utils/stock-units.ts` supaya pemetaannya bisa diuji
 * tanpa Prisma. Aturan (WEB-LOG-01, round 1):
 * - Piutang pelanggan -> type "IN", kategori "Pelunasan Piutang".
 * - Utang supplier -> type "OUT", kategori "Pembayaran Utang Supplier".
 * - Metode non-tunai TETAP dicatat, kategorinya dibedakan
 *   ("... (TRANSFER)") — bukan dilewati diam-diam.
 * - amount <= 0 -> null (tidak ada baris kas).
 */

export type DebtCashDetails = {
  type: "IN" | "OUT";
  category: string;
  description: string;
};

export function debtPaymentCashDetails(args: {
  kind: "customer" | "supplier";
  amount: number;
  debtNumber: string;
  paymentNumber: string;
  paymentMethod: string;
}): DebtCashDetails | null {
  if (args.amount <= 0) return null;
  const isCustomer = args.kind === "customer";
  const baseCategory = isCustomer
    ? "Pelunasan Piutang"
    : "Pembayaran Utang Supplier";
  const category =
    args.paymentMethod === "CASH"
      ? baseCategory
      : `${baseCategory} (${args.paymentMethod})`;
  return {
    type: isCustomer ? "IN" : "OUT",
    category,
    description: isCustomer
      ? `Pelunasan piutang ${args.debtNumber} (${args.paymentNumber})`
      : `Pembayaran utang supplier ${args.debtNumber} (${args.paymentNumber})`,
  };
}
