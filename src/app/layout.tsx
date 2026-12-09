import type { Metadata, Viewport } from "next";
import "./globals.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // viewport-fit=cover: supaya env(safe-area-inset-*) terisi di HP
  // ber-notch / navigasi gestur (bar bawah POS dsb. tidak tertutup).
  viewportFit: "cover",
};

export const metadata: Metadata = {
  title: "TB MASDAR UTAMA",
  icons: {
    icon: "/vercel.svg",
  },
  description: "Sistem Informasi Toko Bangunan Masdar Utama",
  // SEMBUNYIKAN DARI GOOGLE (Nov 2026): situs operasional internal —
  // jangan tampilkan halaman mana pun di hasil pencarian.
  robots: {
    index: false,
    follow: false,
    googleBot: {
      index: false,
      follow: false,
    },
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id">
      <body
        className={`antialiased bg-[#141210] text-stone-100`}
      >
        {children}
        
      </body>
    </html>
  );
}
