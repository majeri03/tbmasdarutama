-- Telusur penjualan POS yang terkena bug diskon item dobel.
--
-- Bug-nya: diskon per item sudah bersih di total_amount, tetapi POS
-- mengirimnya lagi di kolom discount, jadi grand_total kurang sebesar
-- total diskon item pada penjualan itu (selama tidak mentok jepitan
-- diskon di server). Query ini hanya MEMBACA, tidak mengubah data.
--
-- Cara pakai: jalankan di SQL editor Supabase (atau psql) dengan akun
-- baca-saja. Periksa daftar invoice-nya dulu sebelum memutuskan
-- tindak lanjut apa pun; jangan mengubah data lama dari query ini.
--
-- Catatan: penjualan manual (origin MANUAL) dan bot tidak memakai
-- hitungan POS ini, jadi yang ditelusur hanya origin POS yang tidak
-- dibatalkan. Penjualan POS dengan diskon item tetapi discount
-- tersimpan lebih kecil dari total diskon item tidak ditampilkan,
-- karena polanya tidak cocok dengan bug ini.

SELECT
  s."invoiceNumber"                    AS invoice,
  s."createdAt"                        AS tanggal,
  c.type                               AS tipe_customer,
  s.status,
  s."totalAmount"                      AS total_bersih_diskon_item,
  item.total_diskon_item,
  s.discount                           AS diskon_tersimpan,
  s."grandTotal"                       AS total_ditagih,
  s."grandTotal" + item.total_diskon_item AS total_seharusnya,
  item.total_diskon_item               AS kurang_tagih
FROM sales s
JOIN (
  SELECT "saleId", SUM(discount) AS total_diskon_item
  FROM sale_items
  GROUP BY "saleId"
  HAVING SUM(discount) > 0
) item ON item."saleId" = s.id
LEFT JOIN customers c ON c.id = s."customerId"
WHERE s.origin = 'POS'
  AND s.status <> 'CANCELLED'
  AND s.discount >= item.total_diskon_item
ORDER BY s."createdAt";

-- Ringkasan total kurang tagih:
-- SELECT COUNT(*) AS jumlah_invoice,
--        SUM(item.total_diskon_item) AS total_kurang_tagih
-- FROM sales s
-- JOIN (
--   SELECT "saleId", SUM(discount) AS total_diskon_item
--   FROM sale_items GROUP BY "saleId" HAVING SUM(discount) > 0
-- ) item ON item."saleId" = s.id
-- WHERE s.origin = 'POS' AND s.status <> 'CANCELLED'
--   AND s.discount >= item.total_diskon_item;
