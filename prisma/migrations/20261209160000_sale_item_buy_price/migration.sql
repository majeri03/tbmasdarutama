-- Audit ronde 3 (9 Des 2026, LOG-103/107): snapshot harga beli per
-- satuan jual di SaleItem — laporan HPP tidak lagi memakai harga beli
-- master saat ini (yang berubah tiap kali harga beli diedit).
-- Baris lama bernilai 0 -> calcItemCogs memakai fallback harga master.
ALTER TABLE "sale_items" ADD COLUMN IF NOT EXISTS "buyPrice" DECIMAL(15,2) NOT NULL DEFAULT 0;
