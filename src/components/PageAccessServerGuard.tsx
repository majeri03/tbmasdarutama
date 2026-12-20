import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { isPageAccessAllowedForWeb } from "@/lib/page-access-server";
import type { PageKey } from "@/lib/constants/page-access";

/**
 * Gerbang server untuk halaman dashboard yang diatur matriks
 * "Akses Halaman". Dipakai dari layout.tsx segmen halaman itu,
 * jadi isi halaman (termasuk data yang di-fetch server component)
 * tidak pernah dikirim ke role yang halamannya dimatikan
 * SUPER_ADMIN — PageGuard client tetap ada sebagai tampilan,
 * tapi bukan lagi satu-satunya penegak.
 *
 * SUPER_ADMIN selalu lolos; matriks belum terinisialisasi =
 * perilaku lama (lihat page-access-server.ts).
 */
export default async function PageAccessServerGuard({
  pageKey,
  children,
}: {
  pageKey: PageKey;
  children: React.ReactNode;
}) {
  const session = await auth();
  if (!session?.user) {
    redirect("/login");
  }
  const allowed = await isPageAccessAllowedForWeb(pageKey);
  if (!allowed) {
    redirect("/dashboard");
  }
  return <>{children}</>;
}
