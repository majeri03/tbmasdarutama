import { CartItem, CartCalculation, POSCustomer } from "@/types/pos";
import { CustomerType } from "@prisma/client";
import { Decimal } from "@prisma/client/runtime/library";

// Get customer discount based on type
export function getCustomerDiscount(customerType: CustomerType): number {
  switch (customerType) {
    case "GROSIR":
      return 5; // 5%
    case "PROYEK":
      return 10; // 10%
      case "REGULER": // ✅ FIXED: REGULER bukan REGULAR
      return 0;
    default:
      return 0; // Regular = no discount
  }
}
export function isDefaultCustomer(customerCode: string): boolean {
  return customerCode === "CUST-00001"; 
}

// ✅ Convert Prisma Decimal to number
export function decimalToNumber(decimal: number | Decimal): number {
  if (typeof decimal === "number") {
    return decimal;
  }
  return parseFloat(decimal.toString());
}
// Calculate cart totals
export function calculateCart(
  items: CartItem[],
  customer: POSCustomer | null,
  additionalDiscount: number = 0
): CartCalculation {
  // 1. Calculate subtotal (sum of all item subtotals).
  // FIX AUDIT (9 Des 2026, LOG-111): subtotal per baris dijepit di 0 —
  // diskon item yang melebihi harga kotor membuat subtotal negatif di
  // keranjang, padahal server menjepit per-item (prepareCheckoutItems).
  // gross = subtotal + discount; diskon efektif = min(diskon, gross).
  const effItems = items.map((item) => {
    const gross = item.subtotal + item.discount;
    const effDiscount = Math.min(Math.max(item.discount, 0), Math.max(gross, 0));
    return { gross: Math.max(0, gross), subtotal: Math.max(0, gross - effDiscount), discount: effDiscount };
  });
  // subtotal = kotor (sebelum diskon item), supaya rincian di layar
  // terbaca urut: Subtotal - Diskon Item - Diskon Customer - Diskon
  // Total = TOTAL. subtotalNet adalah basis diskon customer dan angka
  // yang sama dengan totalAmount hitung ulang server.
  const subtotal = effItems.reduce((sum, item) => sum + item.gross, 0);
  const subtotalNet = effItems.reduce((sum, item) => sum + item.subtotal, 0);

  // 2. Calculate total item discount
  // BUG #23 (batch 1b): semua komponen diskon dibulatkan SEKALI ke rupiah
  // bulat (Math.round — sama seperti pembulatan formatCurrency) sebelum
  // dipakai menghitung total, supaya angka yang tampil = angka yang disimpan.
  const itemDiscount = Math.round(effItems.reduce((sum, item) => sum + item.discount, 0));

  // 3. Calculate customer discount (percentage based)
  const customerDiscountPercent = customer ? getCustomerDiscount(customer.type) : 0;
  // Diskon persen bisa menghasilkan pecahan rupiah (cth. 5% x Rp2.550 =
  // Rp127,50). Tanpa pembulatan di sini, tampilan membulatkan diskon ke
  // Rp128 tapi total dihitung dari nilai mentah (Rp2.422,50 -> tampil
  // Rp2.423) sehingga keduanya selisih Rp1.
  // Basisnya subtotal NET (sudah bersih diskon item). Diskon item hanya
  // dikurangkan sekali, lewat totalDiscount di bawah terhadap subtotal
  // kotor — bukan lagi dari subtotal net.
  const customerDiscount = Math.round(
    subtotalNet * (customerDiscountPercent / 100)
  );

  // Diskon tambahan (input manual, rupiah) juga dibulatkan ke rupiah bulat.
  // FIX AUDIT (9 Des 2026, LOG-111): dijepit ke [0, sisa subtotal] —
  // diskon negatif menaikkan total tampil, diskon melebihi sisa membuat
  // total tampil lebih kecil dari yang disimpan server (server menjepit
  // total diskon ke totalAmount di computeGrandTotal).
  const roundedAdditionalDiscount = Math.min(
    Math.max(Math.round(additionalDiscount), 0),
    Math.max(0, subtotalNet - customerDiscount)
  );

  // 4. Total discount (item + additional + customer)
  const totalDiscount = itemDiscount + roundedAdditionalDiscount + customerDiscount;

  // 5. Tax (currently 0, prepared for future)
  const tax = 0;

  // 6. Grand total
  const grandTotal = subtotal - totalDiscount + tax;

  return {
    subtotal,
    itemDiscount,
    totalDiscount,
    customerDiscount,
    tax,
    grandTotal: Math.max(0, grandTotal), // Prevent negative
  };
}

// Format currency (Rupiah)
export function formatCurrency(amount: number | Decimal): string {
  const numericAmount = typeof amount === "number" ? amount : decimalToNumber(amount);
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(numericAmount);
}

// Calculate change
export function calculateChange(paid: number, total: number): number {
  return Math.max(0, paid - total);
}

// Validate stock availability
export function validateStock(
  cartItems: CartItem[],
  productId: string,
  requestedQty: number,
  currentStock: number
): { valid: boolean; message?: string } {
  // Check existing quantity in cart
  const existingItem = cartItems.find((item) => item.productId === productId);
  const cartQty = existingItem ? existingItem.quantity : 0;
  const totalNeeded = cartQty + requestedQty;

  if (totalNeeded > currentStock) {
    return {
      valid: false,
      message: `Stock tidak cukup! Tersedia: ${currentStock}, Di keranjang: ${cartQty}, Diminta: ${requestedQty}`,
    };
  }

  return { valid: true };
}

// Generate barcode search query
// Generate barcode search query
export function generateSearchQuery(input: string): {
  barcode?: string;
  code?: string;
  name?: string;
} {
  const trimmedInput = input.trim();
  
  // ✅ If starts with "PRD-" or "BAR-", it's a code/barcode
  if (/^(PRD-|BAR-)/i.test(trimmedInput)) {
    return { 
      barcode: trimmedInput, 
      code: trimmedInput 
    };
  }
  
  // ✅ If all uppercase/numbers/dash, could be code or barcode
  if (/^[A-Z0-9-]+$/.test(trimmedInput)) {
    return { 
      barcode: trimmedInput, 
      code: trimmedInput,
      name: trimmedInput // Also search in name
    };
  }
  
  // ✅ Otherwise, it's a product name
  return { name: trimmedInput };
}