"use client";

import { useCallback, useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { hasMinimumRole } from "@/lib/utils/role";

interface PageGuardProps {
  pageKey: "pos" | "reports_settings" | "po" | "invoice_layout" | "stock_opname" | "salesmen" | "points";
  children: React.ReactNode;
}

// Halaman yang aksesnya ditentukan LANGSUNG oleh role, bukan oleh matriks
// "Akses Halaman" (SUPER_ADMIN yang mengatur). Matriks itu default-nya
// nonaktif untuk ADMIN/KASIR, jadi kalau "salesmen"/"points" masuk matriks,
// KASIR akan terblokir padahal aturannya KASIR+ boleh baca. Karena itu dua
// halaman baru ini dicek dengan hasMinimumRole(KASIR) di bawah —
// SUPER_ADMIN tetap lolos seperti biasa, dan tidak ada baris matriks baru
// yang perlu di-seed di database.
const ROLE_GATED_PAGE_KEYS: Record<string, "KASIR"> = {
  salesmen: "KASIR",
  points: "KASIR",
};

export default function PageGuard({ pageKey, children }: PageGuardProps) {
  const { data: session, status } = useSession();
  const router = useRouter();
  const [allowed, setAllowed] = useState<boolean | null>(null);
  // C-011: bedakan "akses memang ditutup" vs "gagal memeriksa (jaringan)".
  const [fetchFailed, setFetchFailed] = useState(false);

  const normalizeRole = (role?: string) => (role || "").toUpperCase().replace(/[\s-]+/g, "_");
  const isSuperAdmin = normalizeRole(session?.user?.role) === "SUPER_ADMIN";

  const minRole = ROLE_GATED_PAGE_KEYS[pageKey];

  // Reset hasil cek matriks kalau halaman/role berubah — disesuaikan saat
  // render (pola resmi React), bukan setState sinkron di dalam effect.
  const accessKey = `${pageKey}|${normalizeRole(session?.user?.role)}`;
  const [prevAccessKey, setPrevAccessKey] = useState(accessKey);
  if (accessKey !== prevAccessKey) {
    setPrevAccessKey(accessKey);
    setAllowed(null);
    setFetchFailed(false);
  }

  // Ambil matriks akses dari server. State hanya diubah di callback
  // fetch (async), tidak sinkron saat effect berjalan.
  const fetchAccess = useCallback(
    (isCancelled: () => boolean) => {
      fetch("/api/page-access")
        .then((r) => r.json())
        .then((res) => {
          if (isCancelled()) return;
          if (res.success && res.data?.allowedPages) {
            setAllowed(res.data.allowedPages.includes(pageKey));
          } else {
            setAllowed(false);
          }
        })
        .catch(() => {
          if (isCancelled()) return;
          // Gagal jaringan: jangan tampil sebagai "Halaman Tidak Tersedia".
          setFetchFailed(true);
          setAllowed(false);
        });
    },
    [pageKey]
  );

  // Tombol "Coba lagi": reset tampilan lalu ambil ulang matriks.
  const checkAccess = useCallback(() => {
    setFetchFailed(false);
    setAllowed(null);
    fetchAccess(() => false);
  }, [fetchAccess]);

  useEffect(() => {
    if (status === "unauthenticated") {
      router.replace("/login");
    } else if (status === "authenticated" && !isSuperAdmin && !minRole) {
      let cancelled = false;
      fetchAccess(() => cancelled);
      return () => {
        cancelled = true;
      };
    }
  }, [status, isSuperAdmin, minRole, accessKey, fetchAccess, router]);

  // Derived effective permission. Halaman role-gated (salesmen/points)
  // ditentukan langsung dari role sesi, tanpa state/fetch.
  const isEffectiveAllowed = isSuperAdmin
    ? true
    : minRole
      ? status === "authenticated"
        ? hasMinimumRole(session, minRole)
        : null
      : allowed;

  if (status === "loading" || (!isSuperAdmin && isEffectiveAllowed === null)) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[50vh] gap-4">
        <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-red-500"></div>
        <p className="text-stone-500 text-sm">Memverifikasi hak akses halaman...</p>
      </div>
    );
  }

  if (!isEffectiveAllowed) {
    // Gagal memeriksa (mis. jaringan putus): tampilkan error + Coba lagi,
    // bukan "Halaman Tidak Tersedia" yang menyesatkan.
    if (fetchFailed) {
      return (
        <div className="max-w-md mx-auto mt-16 p-8 bg-[#211E1B] border border-white/10 rounded-2xl text-center shadow-lg">
          <h2 className="text-xl font-bold text-stone-100 mb-2">Gagal Memeriksa Hak Akses</h2>
          <p className="text-stone-400 text-sm">
            Tidak bisa terhubung ke server. Periksa koneksi internet, lalu coba lagi.
          </p>
          <button
            onClick={checkAccess}
            className="mt-6 px-5 py-2.5 bg-red-900 hover:bg-red-800 text-white font-semibold rounded-lg transition shadow"
          >
            Coba lagi
          </button>
        </div>
      );
    }
    return (
      <div className="max-w-md mx-auto mt-16 p-8 bg-[#211E1B] border border-white/10 rounded-2xl text-center shadow-lg">
        <div className="text-5xl mb-4">🚫</div>
        <h2 className="text-xl font-bold text-stone-100 mb-2">Halaman Tidak Tersedia</h2>
        <p className="text-stone-400 text-sm">
          Akses ke halaman ini belum dibuka oleh Superadmin untuk Peran Anda saat ini.
        </p>
        <button
          onClick={() => router.replace("/dashboard")}
          className="mt-6 px-5 py-2.5 bg-red-900 hover:bg-red-800 text-white font-semibold rounded-lg transition shadow"
        >
          Kembali ke Beranda
        </button>
      </div>
    );
  }

  return <>{children}</>;
}

