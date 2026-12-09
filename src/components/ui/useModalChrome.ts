"use client";

import { useEffect, useRef } from "react";

// Perilaku standar modal kustom (UI-003/004/005/006).
//
// Repo ini tidak memakai portal / HeadlessUI Dialog kecuali drawer sidebar,
// jadi 40+ modal kustom harus membawa perilakunya sendiri. Hook ini memberi
// tiga hal sekaligus, cukup dengan satu baris di tiap modal:
//   const modalRef = useModalChrome(onClose, isOpen);
//   <div className="modal-overlay" onClick={onClose}>
//     <div ref={modalRef} tabIndex={-1} className="modal-container" ...>
//
// 1. Escape menutup modal — hanya modal PALING ATAS yang merespons
//    (tumpukan internal, untuk modal bersarang z-[60]).
// 2. Focus trap — Tab berputar di dalam modal, tidak bisa keluar ke tombol
//    di halaman belakang (Hapus/Bayar/Checkout). Saat modal dibuka, fokus
//    pindah ke wadah modal (tabIndex -1), BUKAN ke input — supaya keyboard
//    HP tidak langsung muncul.
// 3. Scroll body dikunci selama modal terbuka (hitung bertingkat, jadi
//    modal bersarang tidak membuka kunci terlalu cepat).
//
// onClose disimpan di ref supaya identitas fungsi yang berubah tiap render
// tidak me-restart listener. `active` dipakai modal yang memakai prop
// isOpen (komponen tetap me-render null saat tertutup — hook harus diam
// saat itu); modal yang dirender kondisional oleh parent cukup memanggil
// useModalChrome(onClose) tanpa argumen kedua.

const closeStack: Array<() => void> = [];
let lockCount = 0;
let savedOverflow = "";

function getFocusable(root: HTMLElement): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), ' +
        'select:not([disabled]), textarea:not([disabled]), ' +
        '[tabindex]:not([tabindex="-1"])',
    ),
  ).filter(
    (el) => el.offsetParent !== null || el === document.activeElement,
  );
}

export function useModalChrome(
  onClose?: () => void,
  active = true,
) {
  // Semua wadah modal di repo ini adalah <div>.
  const ref = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  // Simpan onClose terbaru tanpa akses ref saat render (aturan lint
  // react-hooks/refs melarang tulis ref di badan render).
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!active) return;

    if (lockCount === 0) savedOverflow = document.body.style.overflow;
    lockCount += 1;
    document.body.style.overflow = "hidden";

    const close = () => onCloseRef.current?.();
    closeStack.push(close);

    const onKeyDown = (e: KeyboardEvent) => {
      // Hanya modal paling atas yang merespons.
      if (closeStack[closeStack.length - 1] !== close) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
        return;
      }
      if (e.key !== "Tab") return;
      const root = ref.current;
      if (!root) return;
      const focusable = getFocusable(root);
      if (focusable.length === 0) {
        e.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    // Capture: jalan sebelum handler keydown di dalam modal.
    document.addEventListener("keydown", onKeyDown, true);

    // Fokus ke wadah modal (tabIndex -1). Jangan fokus ke input —
    // keyboard HP akan langsung muncul saat modal dibuka.
    const timer = window.setTimeout(() => {
      if (ref.current && !ref.current.contains(document.activeElement)) {
        ref.current.focus({ preventScroll: true });
      }
    }, 0);

    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("keydown", onKeyDown, true);
      const i = closeStack.indexOf(close);
      if (i >= 0) closeStack.splice(i, 1);
      lockCount -= 1;
      if (lockCount === 0) document.body.style.overflow = savedOverflow;
    };
  }, [active]);

  return ref;
}
