"use client";

import { useState, useEffect } from "react";
import { Menu, X, Phone, Mail, LogIn } from "lucide-react";
import Link from "next/link";
import Image from "next/image";

interface Props {
  store: {
    name: string;
    logoUrl?: string | null;
    phone?: string | null;
    email?: string | null;
  } | null;
}

export default function LandingNavbar({ store }: Props) {
  const [isOpen, setIsOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  // Logo rusak/kosong -> jatuh ke monogram huruf (bukan kotak placeholder kosong).
  const [logoBroken, setLogoBroken] = useState(false);

  // Kalau logoUrl berubah (mis. user selesai upload ulang logo asli),
  // beri kesempatan lagi untuk menampilkan logo. Disesuaikan saat render
  // (pola resmi React), bukan lewat effect.
  const logoUrl = store?.logoUrl;
  const [prevLogoUrl, setPrevLogoUrl] = useState(logoUrl);
  if (logoUrl !== prevLogoUrl) {
    setPrevLogoUrl(logoUrl);
    setLogoBroken(false);
  }

  useEffect(() => {
    const handleScroll = () => {
      setScrolled(window.scrollY > 20);
    };

    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  const navLinks = [
    { href: "#home", label: "Home" },
    { href: "#about", label: "Tentang Kami" },
    { href: "#products", label: "Produk" },
    { href: "#contact", label: "Kontak" },
  ];

  // Logo hanya ditampilkan bila URL ada DAN belum terbukti gagal dimuat.
  // `unoptimized` dipakai supaya logo tetap tampil apa pun host-nya
  // (logo tersimpan sebagai URL penuh dari layanan upload; host itu belum
  // tentu terdaftar di next.config `images.remotePatterns`, dan kalau tidak
  // terdaftar, next/image gagal mengoptimasi -> gambar pecah).
  const showLogo = Boolean(store?.logoUrl) && !logoBroken;

  return (
    <nav
      className={`fixed top-0 left-0 right-0 z-50 transition-all duration-300 ${
        scrolled
          ? "glass-card shadow-lg backdrop-blur-xl"
          : "bg-transparent"
      }`}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-20">
          {/* Logo */}
          <Link href="/" className="flex items-center gap-3 group">
            {showLogo ? (
              <div className="relative w-12 h-12 rounded-xl overflow-hidden ring-1 ring-white/15 group-hover:ring-[#E5484D]/40 transition-all bg-white">
                <Image
                  src={store!.logoUrl as string}
                  alt={store?.name || "Logo toko"}
                  fill
                  className="object-contain"
                  unoptimized
                  onError={() => setLogoBroken(true)}
                />
              </div>
            ) : (
              <div className="w-12 h-12 rounded-xl bg-[#7F1D1D] flex items-center justify-center text-white font-bold text-xl">
                {store?.name.charAt(0) || "T"}
              </div>
            )}
            <div className="hidden sm:block">
              <h1 className="text-xl font-bold tracking-tight text-stone-100 group-hover:text-[#E5484D] transition-colors">
                {store?.name || "TB Masdar Utama"}
              </h1>
            </div>
          </Link>

          {/* Desktop Navigation */}
          <div className="hidden md:flex items-center gap-6">
            {navLinks.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="text-stone-300 hover:text-[#E5484D] font-medium transition-colors"
              >
                {link.label}
              </a>
            ))}

            {/* Contact Info */}
            {store?.phone && (
              <a
                href={`tel:${store.phone}`}
                className="flex items-center gap-2 text-stone-400 hover:text-[#E5484D] transition-colors"
              >
                <Phone className="w-4 h-4" />
                <span className="text-sm">{store.phone}</span>
              </a>
            )}

            {/* Login Button */}
            <Link href="/login" className="btn-primary btn-sm">
              <LogIn className="w-4 h-4" />
              Login
            </Link>
          </div>

          {/* Mobile Menu Button */}
          <button
            onClick={() => setIsOpen(!isOpen)}
            aria-label={isOpen ? "Tutup menu" : "Buka menu"}
            aria-expanded={isOpen}
            className="md:hidden min-w-[44px] min-h-[44px] p-2.5 rounded-lg hover:bg-white/10 transition-colors flex items-center justify-center"
          >
            {isOpen ? (
              <X className="w-6 h-6 text-stone-200" />
            ) : (
              <Menu className="w-6 h-6 text-stone-200" />
            )}
          </button>
        </div>
      </div>

      {/* Mobile Menu */}
      {isOpen && (
        <div className="md:hidden glass-card border-t">
          <div className="px-4 py-4 space-y-3">
            {navLinks.map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={() => setIsOpen(false)}
                className="block py-2 text-stone-300 hover:text-[#E5484D] font-medium transition-colors"
              >
                {link.label}
              </a>
            ))}

            {store?.phone && (
              <a
                href={`tel:${store.phone}`}
                className="flex items-center gap-2 py-2 text-stone-400 hover:text-[#E5484D] transition-colors"
              >
                <Phone className="w-4 h-4" />
                {store.phone}
              </a>
            )}

            {store?.email && (
              <a
                href={`mailto:${store.email}`}
                className="flex items-center gap-2 py-2 text-stone-400 hover:text-[#E5484D] transition-colors"
              >
                <Mail className="w-4 h-4" />
                {store.email}
              </a>
            )}

            <Link href="/login" className="btn-primary w-full mt-4">
              <LogIn className="w-4 h-4" />
              Login
            </Link>
          </div>
        </div>
      )}
    </nav>
  );
}
