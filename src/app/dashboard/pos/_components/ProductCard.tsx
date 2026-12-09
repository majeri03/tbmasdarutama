"use client";

import { POSProduct } from "@/types/pos";
import { formatCurrency } from "@/lib/utils/pos-helpers"; // ✅ ADDED: decimalToNumber
import { Package, ShoppingCart } from "lucide-react";
import Image from "next/image";

interface ProductCardProps {
    product: POSProduct;
    onAddToCart: (product: POSProduct) => void;
}

export function ProductCard({ product, onAddToCart }: ProductCardProps) {
    // Get primary unit price (for display)
    const primaryUnit = product.productUnits.find((pu) => pu.isPrimary);
    const displayPrice = primaryUnit ? primaryUnit.sellPrice : 0;

    // Get primary image
    const primaryImage = product.productImages.find((img) => img.isPrimary)?.imageUrl; // ✅ FIXED: productImages

    // Stock badge color
    const stockColor =
        product.currentStock === 0
            ? "bg-[#E5484D]/15 text-[#E5484D]"
            : product.currentStock <= product.minStock
                ? "bg-[#FBBF24]/10 text-[#FBBF24]"
                : "bg-[#4ADE80]/10 text-[#4ADE80]";

    return (
        <div
            className="glass-card group hover:shadow-lg transition-all duration-300 cursor-pointer"
            role="button"
            tabIndex={0}
            aria-label={`Tambah ${product.name} ke keranjang`}
            onClick={() => onAddToCart(product)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onAddToCart(product);
              }
            }}
        >
            {/* Product Image */}
            <div className="relative h-24 md:h-40 bg-white/[0.06] rounded-t-lg overflow-hidden">
                {primaryImage ? (
                    <Image
                        src={primaryImage}
                        alt={product.name}
                        fill
                        className="object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                ) : (
                    <div className="absolute inset-0 flex items-center justify-center">
                        <Package className="w-16 h-16 text-stone-500" />
                    </div>
                )}

                {/* Stock Badge */}
                <div className="absolute top-2 right-2">
                    <span className={`px-2 py-1 rounded-full text-xs font-medium ${stockColor}`}>
                        Stock: {product.currentStock}
                    </span>
                </div>
            </div>

            {/* Product Info */}
            <div className="p-2 md:p-4">
                {/* Product Name */}
                <h3 className="text-xs md:text-sm font-semibold text-stone-100 line-clamp-2 min-h-[2rem] md:min-h-[3rem]">
                    {product.name}
                </h3>

                {/* Product Code */}
                <p className="text-xs text-stone-400 mt-1">{product.code}</p>

                {/* Price & Unit */}
                <div className="mt-3 space-y-3">
                    <div className="flex items-center justify-between">
                    <div>
                        <p className="text-lg font-bold tabular-nums text-[#E5484D]">{formatCurrency(displayPrice)}</p>
                        {primaryUnit && (
                            <p className="text-xs text-stone-400">per {primaryUnit.unit.name}</p>
                        )}
                    </div>
                    </div>
                    {/* Add to Cart Button */}
                    <button
                        onClick={(e) => {
                            e.stopPropagation();
                            onAddToCart(product);
                        }}
                        disabled={product.currentStock <= 0}
                        className="w-full min-h-[44px] py-2.5 bg-[#7F1D1D] text-white rounded-lg hover:bg-[#991B1B] disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-1 md:gap-2"
                    >
                        <ShoppingCart className="w-4 h-4 md:w-5 md:h-5" />
                        <span className="hidden md:inline text-sm md:text-base">Tambah</span>
                    </button>
                </div>
            </div>
        </div>
    );
}