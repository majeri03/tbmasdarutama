import { Suspense } from "react";
import Image from "next/image";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Store } from "lucide-react";
import type { Session } from "next-auth";
import { auth } from "@/lib/auth";
import { collectAuthSessionCookieNames } from "@/lib/auth-cookies";
import { getPublicLandingData } from "@/lib/actions/landing-public.actions";
import LoginForm from "./LoginForm";

// Cek sesi boleh memakai DB, tetapi tidak boleh menahan form login.
// Lima detik cukup untuk cold start normal; melewati itu, cookie yang
// ada diperlakukan sebagai basi dan dibersihkan supaya pengguna bisa
// login ulang daripada terjebak halaman kosong/berputar.
const SESSION_CHECK_TIMEOUT_MS = 5_000;

// Logo hanya hiasan. Bila data landing/DB lambat, ikon toko fallback
// tetap tampil dan form tidak menunggu.
const LOGO_LOAD_TIMEOUT_MS = 2_000;

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number
): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    return await Promise.race([
      promise,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function LoginSessionGate() {
  const cookieStore = await cookies();
  const sessionCookieNames = collectAuthSessionCookieNames(
    cookieStore.getAll()
  );

  // Pengunjung tanpa cookie sesi tidak perlu cek DB sama sekali.
  if (sessionCookieNames.length === 0) return null;

  // FIX (25 Nov 2026, WS-A, batch 1a): keputusan "sudah login" diambil
  // DI SINI (runtime Node, auth() menjalankan cek tokenVersion penuh
  // di DB), BUKAN di middleware. Middleware jalan di Edge Runtime dan
  // tidak bisa membedakan sesi valid dari sesi basi (tokenVersion
  // dicabut / token lawas tanpa klaim tv).
  //
  // FIX (19 Des 2026): cek ini sekarang berjalan di Suspense terpisah
  // sesudah form dirender dan dibatasi waktu. Error/timeout tidak lagi
  // membuat /login blank: cookie yang tidak terbukti valid diarahkan
  // ke route logout untuk dihapus otomatis, lalu kembali ke form.
  let session: Session | null = null;
  try {
    session = await withTimeout(
      auth() as Promise<Session | null>,
      SESSION_CHECK_TIMEOUT_MS
    );
  } catch {
    session = null;
  }

  if (session?.user?.id) {
    redirect("/dashboard");
  }

  // Server Component tidak boleh menghapus cookie sendiri; route
  // logout adalah tempat penghapusan yang aman. Helper di route itu
  // mengenali cookie dasar + pecahan .0/.1 dan mengirim atribut
  // Secure yang wajib untuk nama __Secure-.
  redirect("/api/auth/logout?next=/login");
}

async function LoginLogo() {
  let logoUrl: string | null = null;

  try {
    const result = await withTimeout(
      getPublicLandingData(),
      LOGO_LOAD_TIMEOUT_MS
    );
    logoUrl = result?.data?.store?.logoUrl ?? null;
  } catch {
    logoUrl = null;
  }

  if (!logoUrl) {
    return <Store className="w-10 h-10 text-[#E5484D]" />;
  }

  return (
    <Image
      src={logoUrl}
      alt="Logo"
      width={150}
      height={100}
      className="object-contain rounded-xl"
      priority
    />
  );
}

export default function LoginPage() {
  return (
    <div>
      {/*
        Form dirender sinkron lebih dulu. Cek sesi dan logo berjalan di
        Suspense terpisah, jadi DB lambat/menggantung tidak lagi membuat
        halaman login kosong atau terus memuat.
      */}
      <LoginForm
        logo={
          <Suspense
            fallback={<Store className="w-10 h-10 text-[#E5484D]" />}
          >
            <LoginLogo />
          </Suspense>
        }
      />
      <Suspense fallback={null}>
        <LoginSessionGate />
      </Suspense>
    </div>
  );
}
