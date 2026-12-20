import PageAccessServerGuard from "@/components/PageAccessServerGuard";

// Halaman Stok & Stock Opname: matriks "Akses Halaman" ditegakkan di server (layout ini),
// bukan hanya PageGuard di browser. Role yang halamannya dimatikan
// SUPER_ADMIN dialihkan ke /dashboard sebelum isi halaman dikirim.
export default function Layout({ children }: { children: React.ReactNode }) {
  return <PageAccessServerGuard pageKey="stock_opname">{children}</PageAccessServerGuard>;
}
