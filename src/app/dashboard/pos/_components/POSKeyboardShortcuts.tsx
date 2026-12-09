"use client";

import { useEffect, useRef, useState } from "react";

interface POSKeyboardShortcutsProps {
  onSearchFocus: () => void;
  onCheckout: () => void;
  onClearCart: () => void;
  canCheckout: boolean;
}

export function POSKeyboardShortcuts({
  onSearchFocus,
  onCheckout,
  onClearCart,
  canCheckout,
}: POSKeyboardShortcutsProps) {
  // A-015: F12 tanpa confirm() native — tekan pertama "mengunci"
  // (3 detik), tekan kedua baru mengosongkan. Mencegah hapus keranjang
  // yang tidak sengaja karena salah tekan.
  const [armed, setArmed] = useState(false);
  const armTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (armTimer.current) clearTimeout(armTimer.current);
    };
  }, []);

  useEffect(() => {
    const handleKeyPress = (e: KeyboardEvent) => {
      // Ignore if user is typing in input/textarea
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }

      // F2 - Focus search
      if (e.key === "F2") {
        e.preventDefault();
        onSearchFocus();
      }

      // F9 - Checkout
      if (e.key === "F9" && canCheckout) {
        e.preventDefault();
        onCheckout();
      }

      // F12 - Clear cart (dua langkah: arm lalu konfirmasi)
      if (e.key === "F12") {
        e.preventDefault();
        if (armed) {
          if (armTimer.current) clearTimeout(armTimer.current);
          setArmed(false);
          onClearCart();
        } else {
          setArmed(true);
          armTimer.current = setTimeout(() => setArmed(false), 3000);
        }
      }
    };

    window.addEventListener("keydown", handleKeyPress);
    return () => window.removeEventListener("keydown", handleKeyPress);
  }, [onSearchFocus, onCheckout, onClearCart, canCheckout, armed]);

  return (
    <div className="hidden md:block fixed bottom-4 left-4 glass-card p-3 text-xs text-stone-400 shadow-lg">
      <p className="font-semibold text-stone-100 mb-1">Shortcut Keyboard:</p>
      <div className="space-y-0.5">
        <div className="flex items-center gap-2">
          <kbd className="px-2 py-0.5 bg-white/10 text-stone-200 rounded text-[10px] font-mono">F2</kbd>
          <span>Focus Pencarian</span>
        </div>
        <div className="flex items-center gap-2">
          <kbd className="px-2 py-0.5 bg-white/10 text-stone-200 rounded text-[10px] font-mono">F9</kbd>
          <span>Checkout</span>
        </div>
        <div className="flex items-center gap-2">
          <kbd className="px-2 py-0.5 bg-white/10 text-stone-200 rounded text-[10px] font-mono">F12</kbd>
          <span className={armed ? "text-amber-300 font-semibold" : undefined}>
            {armed ? "Tekan F12 lagi untuk mengosongkan!" : "Kosongkan Keranjang"}
          </span>
        </div>
      </div>
    </div>
  );
}