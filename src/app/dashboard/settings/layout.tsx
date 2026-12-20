import PageAccessServerGuard from "@/components/PageAccessServerGuard";

// Halaman Pengaturan: matriks "Akses Halaman" ditegakkan di server (layout ini),
// bukan hanya PageGuard di browser. Role yang halamannya dimatikan
// SUPER_ADMIN dialihkan ke /dashboard sebelum isi halaman dikirim.
export default function Layout({ children }: { children: React.ReactNode }) {
  return <PageAccessServerGuard pageKey="reports_settings">{children}</PageAccessServerGuard>;
}
