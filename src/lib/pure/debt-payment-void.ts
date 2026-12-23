/**
 * Koreksi pembayaran piutang/utang yang salah catat (murni, tanpa I/O).
 *
 * Pembayaran tidak pernah dihapus diam-diam. Koreksi membuat baris
 * pembalik (amount negatif, nomor `PAY-REV-<nomor asli>`) + kas pembalik,
 * dan baris asli diberi tanda di notes. Dengan begitu:
 * - Jumlah agregat pembayaran (SUM amount) otomatis net, termasuk
 *   hitungan cicilan saat edit penjualan.
 * - Jejak audit utuh: siapa mengoreksi, kapan, dan alasannya tercatat
 *   di notes kedua baris.
 * - Koreksi ganda terdeteksi dari keberadaan baris pembalik / tanda.
 */
export const VOIDED_PAYMENT_MARKER = "[PEMBAYARAN DIBATALKAN/KOREKSI]";

export function reversalPaymentNumber(originalPaymentNumber: string): string {
  return `PAY-REV-${originalPaymentNumber}`;
}

export function isReversalPayment(paymentNumber: string): boolean {
  return paymentNumber.startsWith("PAY-REV-");
}

export function isVoidedPayment(payment: {
  paymentNumber: string;
  notes: string | null | undefined;
}): boolean {
  return (
    isReversalPayment(payment.paymentNumber) ||
    (payment.notes ?? "").includes(VOIDED_PAYMENT_MARKER)
  );
}

export function voidedPaymentNotes(args: {
  originalNotes: string | null | undefined;
  reason: string;
  actorId: string;
  at: Date;
}): string {
  const stamp = args.at.toISOString();
  const line = `${VOIDED_PAYMENT_MARKER} ${stamp} oleh ${args.actorId}: ${args.reason}`;
  return args.originalNotes ? `${args.originalNotes}\n${line}` : line;
}

/**
 * Status utang sesudah satu pembayaran dibalikkan.
 * - Sisa 0 -> PAID (tidak mungkin sesudah void kecuali data lama rusak).
 * - Sudah lewat jatuh tempo -> OVERDUE (konsisten dengan cron).
 * - Belum ada pembayaran tersisa -> UNPAID, selain itu PARTIAL.
 */
export function debtStatusAfterVoid(args: {
  paidAmount: number;
  remainingDebt: number;
  dueDate: Date;
  now: Date;
}): "UNPAID" | "PARTIAL" | "PAID" | "OVERDUE" {
  if (args.remainingDebt <= 0) return "PAID";
  if (args.dueDate.getTime() < args.now.getTime()) return "OVERDUE";
  return args.paidAmount <= 0 ? "UNPAID" : "PARTIAL";
}
