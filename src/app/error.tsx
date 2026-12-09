"use client";

// C-019: sebelumnya tidak ada error.tsx — error render segmen membuat
// halaman putih tanpa jalan keluar. Kini tampil pesan + Coba lagi.
export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex min-h-[50dvh] items-center justify-center p-6">
      <div className="glass-card w-full max-w-md p-8 text-center">
        <h2 className="text-xl font-semibold text-stone-100">Terjadi kesalahan</h2>
        <p className="mt-2 text-sm text-stone-400">
          Halaman gagal dimuat{error?.digest ? ` (kode: ${error.digest})` : ""}. Coba muat ulang
          halaman ini.
        </p>
        <div className="mt-6 flex justify-center gap-2">
          <button onClick={reset} className="btn-primary min-h-[44px]">
            Coba lagi
          </button>
          <a href="/dashboard" className="btn-secondary min-h-[44px] inline-flex items-center">
            Ke Dashboard
          </a>
        </div>
      </div>
    </div>
  );
}
