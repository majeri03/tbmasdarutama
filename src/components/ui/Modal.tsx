"use client";

import type { ReactNode } from "react";
import { useModalChrome } from "./useModalChrome";

// Komponen Modal bersama (C-007 / LOG-603, audit ronde 3, 9 Des 2026).
//
// Sebelumnya: 40+ modal membawa overlay + wadah sendiri-sendiri dengan
// nilai berbeda (mis. bg-black/20 di hapus kategori vs bg-black/70 di
// hapus customer, sebagian tanpa animate-fade-in) — pengguna melihat
// modal yang "berbeda nuansa" antar menu (LOG-604). Hook useModalChrome
// (Escape teratas, focus trap, kunci scroll) sudah bersama sejak lama;
// komponen ini membungkusnya supaya OVERLAY + WADAH juga satu.
//
// Nilai standar (dipakai semua modal yang sudah dimigrasi):
// - overlay: bg-black/70 + backdrop-blur-sm + animate-fade-in
//   (mayoritas modal lama sudah bg-black/70; bg-black/20 dihapus).
// - wadah: glass-card p-6 w-full max-w-md animate-slide-up.
// Modal bersarang / lebar lain: pakai prop maxWidth / className.
// Modal yang dirender kondisional oleh parent: cukup <Modal onClose>.
// Modal yang memakai prop isOpen: parent tetap me-render null saat
// tertutup (seperti pola lama useModalChrome(onClose, isOpen)) —
// hook di dalam Modal menerima `active` untuk itu.
//
// Migrasi bertahap: tiap dialog lama diganti dua div luarnya dengan
// <Modal onClose={...}> ... </Modal> dan hapus impor useModalChrome-nya.
// Sudah dimigrasi: DeleteCategoryDialog, DeleteCustomerDialog.
export const MODAL_OVERLAY_CLASS =
  "fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-fade-in";

export const MODAL_CONTAINER_CLASS =
  "glass-card p-6 w-full max-w-md animate-slide-up";

interface ModalProps {
  onClose: () => void;
  children: ReactNode;
  /** Lebar wadah, mis. "max-w-md" (default) / "max-w-lg" / "max-w-2xl". */
  maxWidth?: string;
  /** Kelas tambahan untuk wadah (mis. "p-0" untuk modal tanpa padding). */
  className?: string;
  /** Dipakai modal yang memakai prop isOpen (default true = selalu aktif). */
  active?: boolean;
}

export function Modal({
  onClose,
  children,
  maxWidth = "max-w-md",
  className = "",
  active = true,
}: ModalProps) {
  const modalRef = useModalChrome(onClose, active);
  return (
    <div className={MODAL_OVERLAY_CLASS} onClick={onClose}>
      <div
        ref={modalRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className={`glass-card p-6 w-full ${maxWidth} animate-slide-up ${className}`}
      >
        {children}
      </div>
    </div>
  );
}
