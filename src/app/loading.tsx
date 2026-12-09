// C-019: sebelumnya tidak ada loading.tsx — saat navigasi antar halaman
// App Router menampilkan halaman lama/beku tanpa umpan balik. Skeleton
// sederhana ini tampil selama segmen dimuat.
export default function Loading() {
  return (
    <div className="flex min-h-[50dvh] items-center justify-center">
      <div className="flex flex-col items-center gap-3">
        <div className="h-12 w-12 animate-spin rounded-full border-b-2 border-[#E5484D]" role="status" aria-label="Memuat halaman" />
        <p className="text-sm text-stone-400">Memuat halaman...</p>
      </div>
    </div>
  );
}
