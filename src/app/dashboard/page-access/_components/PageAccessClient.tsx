"use client";

import { useState } from "react";
import { PAGE_KEYS } from "@/lib/constants/page-access";
import { updatePageAccess } from "@/lib/actions/page-access.actions";
import { Role } from "@prisma/client";
import { latestPageAccessRule } from "@/lib/pure/anomali-live";

export interface Rule {
  id: string;
  pageKey: string;
  role: string;
  enabled: boolean;
  updatedBy: string | null;
  updatedAt: Date | string;
}

interface PageAccessClientProps {
  initialMatrix: Rule[];
}

export default function PageAccessClient({ initialMatrix }: PageAccessClientProps) {
  const [matrix, setMatrix] = useState<Rule[]>(initialMatrix);
  const [updating, setUpdating] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  // B-020: sebelumnya sekali ketuk langsung mengubah hak akses
  // (salah ketuk bisa mengunci role dari halaman) — kini dua langkah.
  const [confirmingKey, setConfirmingKey] = useState<string | null>(null);

  const toggle = async (pageKey: string, role: Role, curr: boolean) => {
    const toggleKey = `${pageKey}-${role}`;
    if (confirmingKey !== toggleKey) {
      setConfirmingKey(toggleKey);
      setTimeout(() => setConfirmingKey((v) => (v === toggleKey ? null : v)), 3000);
      return;
    }
    setConfirmingKey(null);
    const updatingKey = toggleKey;
    setUpdating(updatingKey);
    setError(null);
    setMsg(null);

    try {
      const res = await updatePageAccess(pageKey, role, !curr);
      if (res.success && res.data) {
        setMatrix((prev) =>
          prev.map((item) =>
            item.pageKey === pageKey && item.role === role
              ? {
                  ...item,
                  enabled: !curr,
                  updatedBy: res.data?.updatedBy || "Superadmin",
                  updatedAt: res.data?.updatedAt || new Date().toISOString(),
                }
              : item
          )
        );
        const label = PAGE_KEYS.find((p) => p.key === pageKey)?.label || pageKey;
        setMsg(`Berhasil mengubah akses ${role} untuk ${label} menjadi ${!curr ? "AKTIF" : "NONAKTIF"}.`);
        setTimeout(() => setMsg(null), 3000);
      } else {
        setError(res.error || "Gagal memperbarui hak akses.");
      }
    } catch {
      setError("Kesalahan koneksi saat menyimpan perubahan.");
    } finally {
      setUpdating(null);
    }
  };

  return (
    <div className="space-y-6">
      {error && <div className="p-3 bg-red-500/15 text-red-300 rounded-lg text-sm">{error}</div>}
      {msg && <div className="p-3 bg-green-500/15 text-green-400 rounded-lg text-sm transition-opacity">{msg}</div>}

      {/* WS-4 (27 Nov 2026): tabel butuh scroll horizontal di HP — dulu
          terpotong di dalam glass-card overflow-hidden. */}
      <div className="glass-card overflow-hidden">
        <div className="overflow-x-auto">
        <table className="min-w-[720px] divide-y divide-white/10">
          <thead className="bg-white/[0.06]">
            <tr>
              <th className="px-6 py-3 text-left text-xs font-bold text-stone-400 uppercase">Halaman</th>
              <th className="px-6 py-3 text-center text-xs font-bold text-stone-400 uppercase">Admin</th>
              <th className="px-6 py-3 text-center text-xs font-bold text-stone-400 uppercase">Kasir</th>
              <th className="px-6 py-3 text-left text-xs font-bold text-stone-400 uppercase">Update Terakhir</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/10">
            {PAGE_KEYS.map((page) => {
              const rAdmin = matrix.find((m) => m.pageKey === page.key && m.role === "ADMIN");
              const rKasir = matrix.find((m) => m.pageKey === page.key && m.role === "KASIR");
              // Baris yang paling baru diubah — dulu logikanya terbalik
              // sehingga tanggal tidak berubah sesudah toggle Kasir.
              const last = latestPageAccessRule([rAdmin, rKasir]);

              return (
                <tr key={page.key} className="hover:bg-white/[0.04]">
                  <td className="px-6 py-4 font-semibold text-stone-100">{page.label}</td>
                  <td className="px-6 py-4 text-center">
                    <button
                      onClick={() => toggle(page.key, Role.ADMIN, !!rAdmin?.enabled)}
                      disabled={updating !== null}
                      aria-label={confirmingKey === `${page.key}-ADMIN` ? "Ketuk lagi untuk mengubah akses Admin" : `Ubah akses Admin untuk ${page.key}`}
                      className={`min-w-[64px] min-h-[44px] px-3 py-2.5 rounded text-xs font-bold text-white transition ${
                        confirmingKey === `${page.key}-ADMIN`
                          ? "bg-red-600"
                          : rAdmin?.enabled
                            ? "bg-[#7F1D1D] hover:bg-[#991B1B]"
                            : "bg-stone-600 hover:bg-stone-500"
                      } ${updating === `${page.key}-ADMIN` ? "opacity-50" : ""}`}
                    >
                      {confirmingKey === `${page.key}-ADMIN` ? "YAKIN?" : rAdmin?.enabled ? "AKTIF" : "NONAKTIF"}
                    </button>
                  </td>
                  <td className="px-6 py-4 text-center">
                    <button
                      onClick={() => toggle(page.key, Role.KASIR, !!rKasir?.enabled)}
                      disabled={updating !== null}
                      aria-label={confirmingKey === `${page.key}-KASIR` ? "Ketuk lagi untuk mengubah akses Kasir" : `Ubah akses Kasir untuk ${page.key}`}
                      className={`min-w-[64px] min-h-[44px] px-3 py-2.5 rounded text-xs font-bold text-white transition ${
                        confirmingKey === `${page.key}-KASIR`
                          ? "bg-red-600"
                          : rKasir?.enabled
                            ? "bg-[#7F1D1D] hover:bg-[#991B1B]"
                            : "bg-stone-600 hover:bg-stone-500"
                      } ${updating === `${page.key}-KASIR` ? "opacity-50" : ""}`}
                    >
                      {confirmingKey === `${page.key}-KASIR` ? "YAKIN?" : rKasir?.enabled ? "AKTIF" : "NONAKTIF"}
                    </button>
                  </td>
                  <td className="px-6 py-4 text-sm text-stone-400">
                    {last
                      ? `${last.updatedBy || "-"} (${new Date(last.updatedAt).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" })})`
                      : "-"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
      </div>
    </div>
  );
}
