// C-019: sebelumnya tidak ada not-found.tsx — URL salah menampilkan
// halaman kosong/error default. Kini tampil pesan + jalan kembali.
export default function NotFound() {
  return (
    <div className="flex min-h-[50dvh] items-center justify-center p-6">
      <div className="glass-card w-full max-w-md p-8 text-center">
        <h2 className="text-xl font-semibold text-stone-100">Halaman tidak ditemukan</h2>
        <p className="mt-2 text-sm text-stone-400">
          Alamat yang dibuka tidak ada atau sudah dipindahkan.
        </p>
        <a
          href="/dashboard"
          className="btn-primary mt-6 inline-flex min-h-[44px] items-center justify-center"
        >
          Kembali ke Dashboard
        </a>
      </div>
    </div>
  );
}
