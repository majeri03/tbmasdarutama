"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import { X, Image as ImageIcon, ZoomIn } from "lucide-react";
import { useModalChrome } from "@/components/ui/useModalChrome";

interface ProductImage {
  id: string;
  imageUrl: string;
  isPrimary: boolean;
}

interface ProductImageDisplayProps {
  images: ProductImage[];
  productName: string;
  variant?: "thumbnail" | "gallery";
}

export function ProductImageDisplay({
  images,
  productName,
  variant = "thumbnail",
}: ProductImageDisplayProps) {
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const modalRef = useModalChrome(() => setSelectedImage(null), selectedImage !== null);

  if (!images || images.length === 0) {
    return (
      <div className="flex items-center justify-center w-20 h-20 rounded-lg bg-white/10 border-2 border-dashed border-white/15">
        <div className="text-center">
          <ImageIcon className="w-8 h-8 text-stone-400 mx-auto mb-1" />
          <p className="text-xs text-stone-400">Tidak ada gambar</p>
        </div>
      </div>
    );
  }

  const primaryImage = images.find((img) => img.isPrimary) || images[0];

  // B-002: lightbox dirender via portal ke document.body supaya lolos
  // dari ancestor ber-backdrop-filter (.glass-card / .modal-container)
  // yang selama ini menjebak `fixed inset-0` di dalam kartu/modal.
  const lightbox = selectedImage
    ? createPortal(
        <div
          className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/80 animate-fade-in"
          onClick={() => setSelectedImage(null)}
        >
          <button
            onClick={() => setSelectedImage(null)}
            aria-label="Tutup gambar"
            className="absolute top-4 right-4 min-w-[44px] min-h-[44px] p-2.5 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors flex items-center justify-center"
          >
            <X className="w-6 h-6" />
          </button>
          <div ref={modalRef} tabIndex={-1} role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} className="relative max-w-4xl max-h-[90vh] w-full h-full">
            <Image
              src={selectedImage}
              alt={productName}
              fill
              className="object-contain"
              sizes="(max-width: 768px) 100vw, 80vw"
            />
          </div>
        </div>,
        document.body
      )
    : null;

  if (variant === "thumbnail") {
    return (
      <>
      <div
        role="button"
        tabIndex={0}
        aria-label={`Lihat gambar ${productName}`}
        onClick={() => setSelectedImage(primaryImage.imageUrl)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setSelectedImage(primaryImage.imageUrl);
          }
        }}
        className="relative w-20 h-20 rounded-lg overflow-hidden bg-white/10 group cursor-pointer">
        <Image
          src={primaryImage.imageUrl}
          alt={productName}
          fill
          className="object-cover"
          sizes="80px"
        />
        <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center">
          <ZoomIn className="w-5 h-5 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
        </div>
        {images.length > 1 && (
          <div className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/70 text-white text-xs font-semibold">
            +{images.length - 1}
          </div>
        )}
      </div>
      {lightbox}
      </>
    );
  }

  // Gallery variant
  return (
    <>
      <div className="space-y-3">
        {/* Primary Image */}
        <div
          className="relative w-full h-64 rounded-xl overflow-hidden bg-white/10 cursor-pointer group"
          onClick={() => setSelectedImage(primaryImage.imageUrl)}
        >
          <Image
            src={primaryImage.imageUrl}
            alt={productName}
            fill
            className="object-cover"
            sizes="(max-width: 768px) 100vw, 50vw"
          />
          <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center">
            <ZoomIn className="w-8 h-8 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
          </div>
          {primaryImage.isPrimary && (
            <div className="absolute top-3 left-3 px-2 py-1 rounded-lg bg-red-900 text-white text-xs font-semibold">
              Gambar Utama
            </div>
          )}
        </div>

        {/* Thumbnails */}
        {images.length > 1 && (
          <div className="grid grid-cols-5 gap-2">
            {images.map((image) => (
              <div
                key={image.id}
                className={`relative h-16 rounded-lg overflow-hidden bg-white/10 cursor-pointer group ${
                  image.id === primaryImage.id ? "ring-2 ring-[#E5484D]" : ""
                }`}
                onClick={() => setSelectedImage(image.imageUrl)}
              >
                <Image
                  src={image.imageUrl}
                  alt={productName}
                  fill
                  className="object-cover"
                  sizes="80px"
                />
                <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors" />
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Lightbox (portal ke body — B-002) */}
      {lightbox}
    </>
  );
}