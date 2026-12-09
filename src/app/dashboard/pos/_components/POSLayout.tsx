"use client";

import { ReactNode } from "react";

interface POSLayoutProps {
  children: ReactNode;
  cart: ReactNode;
  customer: ReactNode;
  cartItemsCount: number; 
}

export function POSLayout({ children, cart, customer, cartItemsCount }: POSLayoutProps) {
  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#141210] space-y-2 p-6">
      {/* Header */}
      <div className="flex-shrink-0 h-14 md:h-16 glass-card border-b border-white/10 flex items-center justify-between px-3 md:px-6">
        <div>
          <h1 className="text-lg md:text-2xl font-bold text-stone-100 tracking-tight">
            Point of Sale
          </h1>
          <p className="text-[10px] md:text-xs text-stone-400 hidden md:block">Sistem Kasir TB Masdar Utama</p>
        </div>
        <div className="flex items-center gap-2 md:gap-4">
          <div className="text-right">
            <p className="text-[10px] text-stone-400 hidden md:block">Tanggal</p>
            <p className="text-xs md:text-sm font-semibold text-stone-100">
              {new Date().toLocaleDateString("id-ID", {
                day: "numeric",
                month: "short",
              })}
            </p>
          </div>
        </div>
      </div>

      {/* Main Content - RESPONSIVE */}
      <div className="flex-1 flex flex-col md:flex-row overflow-hidden">
        {/* Left Side - Products (Mobile: Full Width, Desktop: Flex-1) */}
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Customer Selector */}
          <div className="flex-shrink-0 p-2 md:p-4">{customer}</div>

          {/* Products Area */}
          <div className="flex-1 overflow-y-auto p-2 md:p-4 pb-20 md:pb-4">{children}</div>
        </div>

        {/* Right Side - Cart (Mobile: Hidden, Desktop: Sidebar) */}
        <div className="hidden md:flex md:w-96 flex-shrink-0 glass-panel-strong rounded-2xl flex-col mb-2 bg-white/[0.16]">
          {cart}
        </div>
      </div>

      {/* Mobile Cart Button (Fixed Bottom)
          Fase 5: sebelumnya z-50, sama dengan .modal-overlay dan
          dirender SETELAH {children} di DOM — saat modal POS dibuka
          di HP, bar ini menimpa tepi bawah modal (tombol di footer
          modal tertutup + bar tetap bisa diklik). Kini z-40: tetap di
          atas konten halaman, selalu di bawah modal (z-50). */}
      <div className="md:hidden fixed bottom-0 left-0 right-0 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] glass-card border-t border-white/10 z-40">
        <button
          onClick={() => {
            // Akan ditambahkan fungsi untuk buka cart modal
            const event = new CustomEvent('openMobileCart');
            window.dispatchEvent(event);
          }}
          className="w-full py-3 bg-[#7F1D1D] text-white rounded-lg font-semibold flex items-center justify-center gap-2"
        >
          <span>Lihat Keranjang ({cartItemsCount})</span>
        </button>
      </div>
    </div>
  );
}