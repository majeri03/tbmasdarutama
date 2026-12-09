"use client";

import { CartItem as CartItemType } from "@/types/pos";
import { formatCurrency } from "@/lib/utils/pos-helpers";
import { Minus, Plus, Trash2 } from "lucide-react";

interface CartItemProps {
  item: CartItemType;
  onUpdateQuantity: (productId: string, unitId: string, quantity: number) => void;
  onUpdateDiscount: (productId: string, unitId: string, discount: number) => void;
  onRemove: (productId: string, unitId: string) => void;
  onUpdateUnit?: (itemId: string, newUnitId: string, newPrice: number) => void;
}

export function CartItem({ item, onUpdateQuantity, onUpdateDiscount, onRemove, onUpdateUnit}: CartItemProps) {
  const handleUnitChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const newUnitId = e.target.value;
    // Cari data unit yang dipilih dari availableUnits
    const selectedUnit = item.availableUnits.find(u => u.unitId === newUnitId);
    
    if (selectedUnit && onUpdateUnit) {
      // Panggil fungsi update di parent
      onUpdateUnit(item.id, selectedUnit.unitId, selectedUnit.price);
    }
  };
  return (
    <div className="glass-panel-strong rounded-xl p-3 bg-white/[0.16] transition-colors">
      {/* Product Name */}
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="flex-1 min-w-0">
          <h4 className="font-medium text-stone-100 text-sm truncate">{item.productName}</h4>
          
          {/* LOGIC DROPDOWN DISINI */}
          <div className="flex items-center gap-2 mt-1">
            <span className="text-xs text-stone-400">{item.productCode} •</span>
            
            {item.availableUnits && item.availableUnits.length > 1 ? (
              // Jika ada lebih dari 1 satuan, tampilkan Dropdown
              <select 
                className="text-xs border border-white/15 rounded px-1 py-0.5 bg-[#211E1B] text-stone-200 focus:outline-none focus:ring-1 focus:ring-[#7F1D1D] cursor-pointer"
                value={item.unitId}
                onChange={handleUnitChange}
              >
                {item.availableUnits.map((unit) => (
                  <option key={unit.unitId} value={unit.unitId}>
                    {unit.unitName}
                  </option>
                ))}
              </select>
            ) : (
              // Jika cuma 1 satuan, tampilkan teks biasa
              <span className="text-xs text-stone-400">{item.unitName}</span>
            )}
          </div>

        </div>
        <button
          onClick={() => onRemove(item.productId, item.unitId)}
          aria-label={`Hapus ${item.productName} dari keranjang`}
          className="min-w-[44px] min-h-[44px] p-2.5 text-[#E5484D] hover:opacity-80 transition-colors flex items-center justify-center"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>

      {/* Price */}
      <div className="text-sm text-stone-300 mb-2">
        {formatCurrency(item.unitPrice)} x {item.quantity} = {formatCurrency(item.unitPrice * item.quantity)}
      </div>

      {/* Quantity Controls */}
      <div className="flex items-center gap-2 mb-2">
        <span className="text-xs text-stone-400 w-16">Jumlah:</span>
        <div className="flex items-center gap-1">
          <button
            onClick={() => onUpdateQuantity(item.productId, item.unitId, item.quantity - 1)}
            disabled={item.quantity <= 1}
            aria-label="Kurangi jumlah"
            className="min-w-[44px] min-h-[44px] rounded bg-white/10 hover:bg-white/15 text-stone-200 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center"
          >
            <Minus className="w-4 h-4" />
          </button>
          <input
            type="number" inputMode="numeric"
            value={item.quantity}
            onChange={(e) => {
              const qty = parseInt(e.target.value) || 1;
              onUpdateQuantity(item.productId, item.unitId, qty);
            }}
            className="w-16 h-11 text-center border border-white/15 bg-white/[0.06] text-stone-100 rounded focus:outline-none focus:ring-1 focus:ring-[#7F1D1D]"
            min="1"
            aria-label="Jumlah"
          />
          <button
            onClick={() => onUpdateQuantity(item.productId, item.unitId, item.quantity + 1)}
            aria-label="Tambah jumlah"
            className="min-w-[44px] min-h-[44px] rounded bg-white/10 hover:bg-white/15 text-stone-200 flex items-center justify-center"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Discount */}
      <div className="flex items-center gap-2">
        <span className="text-xs text-stone-400 w-16">Diskon:</span>
        <div className="flex items-center gap-1 flex-1">
          <span className="text-xs text-stone-400">Rp</span>
          <input
            type="number" inputMode="numeric"
            value={item.discount}
            onChange={(e) => {
              const discount = parseFloat(e.target.value) || 0;
              onUpdateDiscount(item.productId, item.unitId, discount);
            }}
            className="flex-1 h-11 px-2 text-base border border-white/15 bg-white/[0.06] text-stone-100 rounded focus:outline-none focus:ring-1 focus:ring-[#7F1D1D]"
            min="0"
            placeholder="0"
            aria-label="Diskon (Rp)"
          />
        </div>
      </div>

      {/* Subtotal */}
      <div className="mt-2 pt-2 border-t border-white/10 flex justify-between items-center">
        <span className="text-xs text-stone-400">Subtotal:</span>
        <span className="font-semibold tabular-nums text-[#E5484D]">{formatCurrency(item.subtotal)}</span>
      </div>
    </div>
  );
}