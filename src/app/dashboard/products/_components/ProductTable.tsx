"use client";

import { useEffect, useRef, useState } from "react";
import { Search, Filter, Edit2, Trash2, Eye, Power, ChevronLeft, ChevronRight, RotateCcw, Undo2 } from "lucide-react";
import { ProductStockBadge } from "./ProductStockBadge";
import { ProductUnitDisplay } from "./ProductUnitDisplay";
import { ProductImageDisplay } from "./ProductImageDisplay";
import { DeleteProductDialog } from "./DeleteProductDialog";
import { toggleProductStatus, getDeletedProducts, restoreProduct } from "@/lib/actions/product.actions";
import { useSession } from "next-auth/react";
import { hasPermission } from "@/lib/utils/role";

interface Category {
  id: string;
  name: string;
}

interface SubCategory {
  id: string;
  name: string;
  categoryId: string;
}

interface Supplier {
  id: string;
  code: string;
  name: string;
  phone: string | null;
}

interface Unit {
  id: string;
  name: string;
}

interface ProductUnit {
  id: string;
  unitId: string;
  conversionValue: number;
  buyPrice: number;
  sellPrice: number;
  isPrimary: boolean;
  unit: Unit;
}

interface ProductImage {
  id: string;
  imageUrl: string;
  isPrimary: boolean;
}

interface Product {
  id: string;
  code: string;
  barcode: string | null;
  name: string;
  description: string | null;
  currentStock: number;
  minStock: number;
  isActive: boolean;
  createdAt: Date;              // TAMBAHKAN
  updatedAt: Date;              // TAMBAHKAN
  deletedAt?: Date | null;      // Item 66: terisi untuk produk yang dihapus
  categoryId: string;           // TAMBAHKAN
  subCategoryId: string | null; // TAMBAHKAN
  supplierId: string | null;    // TAMBAHKAN
  category: Category;
  subCategory: SubCategory | null;
  supplier: Supplier | null;
  productUnits: ProductUnit[];
  productImages: ProductImage[];
  _count: {
    productImages: number;
    saleItems: number;
    purchaseItems: number;
  };
}

interface ProductTableProps {
  initialProducts: Product[];
  initialTotal: number;
  initialPage: number;
  initialLimit: number;
  categories: Category[];
  suppliers: Supplier[];
  onEdit: (product: Product) => void;
  onView: (product: Product) => void;
  onRefresh: (params: {
    search?: string;
    page?: number;
    categoryId?: string;
    supplierId?: string;
    isActive?: boolean | null;
    lowStock?: boolean;
  }) => void;
  onSuccess: (message: string) => void;
  onError: (error: string) => void;
}

export function ProductTable({
  initialProducts,
  initialTotal,
  initialPage,
  initialLimit,
  categories,
  suppliers,
  onEdit,
  onView,
  onRefresh,
  onSuccess,
  onError,
}: ProductTableProps) {
  const { data: session } = useSession();
  // Edit/nonaktifkan produk = EDIT_PRODUCT, hapus/pulihkan =
  // DELETE_PRODUCT (keduanya ADMIN+ di server); KASIR hanya melihat.
  const canEditProduct = hasPermission(session, "EDIT_PRODUCT");
  const canDeleteProduct = hasPermission(session, "DELETE_PRODUCT");
  const [products, setProducts] = useState<Product[]>(initialProducts);
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("");
  const [selectedSupplier, setSelectedSupplier] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<boolean | null>(null);
  const [lowStockFilter, setLowStockFilter] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [currentPage, setCurrentPage] = useState(initialPage);
  const [deleteProduct, setDeleteProduct] = useState<Product | null>(null);
  const [togglingStatus, setTogglingStatus] = useState<string | null>(null);
  // Item 66: tampilan produk yang di-soft-delete + tombol restore.
  const [showDeleted, setShowDeleted] = useState(false);
  const [deletedProducts, setDeletedProducts] = useState<Product[]>([]);
  const [loadingDeleted, setLoadingDeleted] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  // Item 64: sinkronkan state lokal dengan data server. Sebelumnya
  // `products` hanya diisi sekali dari initialProducts, jadi setelah
  // simpan (router.refresh() dari ProductsClient) tabel tetap
  // menampilkan harga lama sampai full reload manual.
  useEffect(() => {
    setProducts(initialProducts);
  }, [initialProducts]);

  const totalPages = Math.ceil(initialTotal / initialLimit);
  // Initialize filters from URL on mount
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const urlParams = new URLSearchParams(window.location.search);

      const urlSearch = urlParams.get('search');
      const urlCategory = urlParams.get('categoryId');
      const urlSupplier = urlParams.get('supplierId');
      const urlIsActive = urlParams.get('isActive');
      const urlLowStock = urlParams.get('lowStock');

      if (urlSearch) setSearch(urlSearch);
      if (urlCategory) setSelectedCategory(urlCategory);
      if (urlSupplier) setSelectedSupplier(urlSupplier);
      if (urlIsActive) setStatusFilter(urlIsActive === 'true');
      if (urlLowStock) setLowStockFilter(urlLowStock === 'true');
    }
  }, []);
  // B-001: debounce 400 ms — sebelumnya tiap ketikan langsung
  // onRefresh -> full reload, input kehilangan fokus & keyboard menutup.
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    };
  }, []);

  // Handle search
  const handleSearch = (value: string) => {
    setSearch(value);
    setCurrentPage(1);
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    searchTimerRef.current = setTimeout(() => {
      onRefresh({
        search: value,
        page: 1,
        categoryId: selectedCategory || undefined,
        supplierId: selectedSupplier || undefined,
        isActive: statusFilter,
        lowStock: lowStockFilter,
      });
    }, 400);
  };

  // Handle filter change
  // const handleFilterChange = () => {
  //   setCurrentPage(1);
  //   onRefresh({
  //     search,
  //     page: 1,
  //     categoryId: selectedCategory || undefined,
  //     supplierId: selectedSupplier || undefined,
  //     isActive: statusFilter === null ? undefined : statusFilter,  // Convert null to undefined
  //     lowStock: lowStockFilter,
  //   });
  // };

  // Handle page change
  const handlePageChange = (page: number) => {
    setCurrentPage(page);
    onRefresh({
      search,
      page,
      categoryId: selectedCategory || undefined,
      supplierId: selectedSupplier || undefined,
      isActive: statusFilter,
      lowStock: lowStockFilter,
    });
  };

  // B-014: sebelumnya sekali ketuk langsung mengubah status —
  // kini dua langkah (klik pertama mengunci 3 detik).
  const [confirmingToggleId, setConfirmingToggleId] = useState<string | null>(null);

  // Handle toggle status
  const handleToggleStatus = async (product: Product) => {
    if (confirmingToggleId !== product.id) {
      setConfirmingToggleId(product.id);
      setTimeout(() => setConfirmingToggleId((v) => (v === product.id ? null : v)), 3000);
      return;
    }
    setConfirmingToggleId(null);
    setTogglingStatus(product.id);

    try {
      const result = await toggleProductStatus(product.id);

      if (result.success) {
        // Update local state
        setProducts(prev =>
          prev.map(p =>
            p.id === product.id ? { ...p, isActive: !p.isActive } : p
          )
        );
        onSuccess(result.message!);
      } else {
        onError(result.error!);
      }
    } catch (error) {
      console.error("Toggle status error:", error);
      onError("Gagal mengubah status produk.");
    } finally {
      setTogglingStatus(null);
    }
  };

  // Item 66: tampilkan / sembunyikan daftar produk yang dihapus.
  // Dialog hapus menjanjikan produk "bisa direstore jika diperlukan",
  // tapi sebelumnya tidak ada satu pun tempat untuk melihat produk
  // yang sudah dihapus (daftar + filter Nonaktif selalu mengecualikan
  // deletedAt != null) dan restoreProduct tidak pernah dipanggil UI.
  const handleToggleDeleted = async (show: boolean) => {
    setShowDeleted(show);
    if (!show) return;
    setLoadingDeleted(true);
    try {
      const result = await getDeletedProducts();
      if (result.success) {
        setDeletedProducts((result.data as unknown as Product[]) || []);
      } else {
        onError(result.error || "Gagal memuat produk yang dihapus.");
        setShowDeleted(false);
      }
    } catch (error) {
      console.error("Load deleted products error:", error);
      onError("Gagal memuat produk yang dihapus.");
      setShowDeleted(false);
    } finally {
      setLoadingDeleted(false);
    }
  };

  // Item 66: pulihkan produk yang dihapus, lalu keluarkan dari daftar.
  const handleRestore = async (product: Product) => {
    setRestoringId(product.id);
    try {
      const result = await restoreProduct(product.id);
      if (result.success) {
        setDeletedProducts(prev => prev.filter(p => p.id !== product.id));
        onSuccess(result.message!);
      } else {
        onError(result.error!);
      }
    } catch (error) {
      console.error("Restore product error:", error);
      onError("Gagal restore produk.");
    } finally {
      setRestoringId(null);
    }
  };

  // Reset filters
  const handleResetFilters = () => {
    setSearch("");
    setSelectedCategory("");
    setSelectedSupplier("");
    setStatusFilter(null);
    setLowStockFilter(false);
    setCurrentPage(1);
    onRefresh({ page: 1 });
  };

  const activeFilterCount =
    (search ? 1 : 0) +
    (selectedCategory ? 1 : 0) +
    (selectedSupplier ? 1 : 0) +
    (statusFilter !== null ? 1 : 0) +
    (lowStockFilter ? 1 : 0);

  return (
    <div className="space-y-4">
      {/* Search & Filter Bar */}
      <div className="glass-card p-4">
        <div className="flex flex-col md:flex-row gap-3">
          {/* Search Input */}
          <div className="flex-1 relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-stone-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => handleSearch(e.target.value)}
              placeholder="Cari produk (nama, kode, barcode)..."
              className="glass-input pl-10"
            />
          </div>

          {/* Filter Toggle Button */}
          <button
            onClick={() => setShowFilters(!showFilters)}
            className={`btn-secondary relative ${activeFilterCount > 0 ? "ring-2 ring-[#E5484D]" : ""
              }`}
          >
            <Filter className="w-4 h-4" />
            <span>Filter</span>
            {activeFilterCount > 0 && (
              <span className="absolute -top-2 -right-2 w-5 h-5 rounded-full bg-red-900 text-white text-xs font-bold flex items-center justify-center">
                {activeFilterCount}
              </span>
            )}
          </button>

          {/* Item 66: tombol untuk melihat produk yang sudah dihapus
              (soft-delete) supaya bisa direstore. */}
          {canDeleteProduct && (
          <button
            onClick={() => handleToggleDeleted(!showDeleted)}
            className={`btn-secondary relative ${showDeleted ? "ring-2 ring-amber-500" : ""}`}
            aria-label="Tampilkan produk yang sudah dihapus (bisa direstore)"
            title="Tampilkan produk yang sudah dihapus (bisa direstore)"
          >
            <Undo2 className="w-4 h-4" />
            <span>Produk Dihapus</span>
          </button>
          )}
        </div>

        {/* Advanced Filters */}
        {showFilters && (
          <div className="mt-4 pt-4 border-t border-white/10 animate-slide-down">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
              {/* Category Filter */}
              <div>
                <label className="block text-xs font-medium text-stone-300 mb-1">
                  Kategori
                </label>
                <select
                  value={selectedCategory}
                  onChange={(e) => {
                    const newCategory = e.target.value;
                    setSelectedCategory(newCategory);

                    // Trigger refresh dengan setTimeout
                    setTimeout(() => {
                      setCurrentPage(1);
                      onRefresh({
                        search,
                        page: 1,
                        categoryId: newCategory || undefined,
                        supplierId: selectedSupplier || undefined,
                        isActive: statusFilter === null ? undefined : statusFilter,
                        lowStock: lowStockFilter,
                      });
                    }, 0);
                  }}
                  className="glass-input text-sm"
                >
                  <option value="">Semua Kategori</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Supplier Filter */}
              <div>
                <label className="block text-xs font-medium text-stone-300 mb-1">
                  Supplier
                </label>
                <select
                  value={selectedSupplier}
                  onChange={(e) => {
                    const newSupplier = e.target.value;
                    setSelectedSupplier(newSupplier);

                    // Trigger refresh dengan setTimeout
                    setTimeout(() => {
                      setCurrentPage(1);
                      onRefresh({
                        search,
                        page: 1,
                        categoryId: selectedCategory || undefined,
                        supplierId: newSupplier || undefined,
                        isActive: statusFilter === null ? undefined : statusFilter,
                        lowStock: lowStockFilter,
                      });
                    }, 0);
                  }}
                  className="glass-input text-sm"
                >
                  <option value="">Semua Supplier</option>
                  {suppliers.map((sup) => (
                    <option key={sup.id} value={sup.id}>
                      {sup.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Status Filter */}
              <div>
                <label className="block text-xs font-medium text-stone-300 mb-1">
                  Status
                </label>
                <select
                  value={statusFilter === null ? "" : statusFilter ? "active" : "inactive"}
                  onChange={(e) => {
                    const value = e.target.value;
                    const newStatus = value === "" ? null : value === "active" ? true : false;  // Explicit true/false
                    setStatusFilter(newStatus);

                    // Trigger refresh dengan setTimeout agar state updated
                    setTimeout(() => {
                      setCurrentPage(1);
                      onRefresh({
                        search,
                        page: 1,
                        categoryId: selectedCategory || undefined,
                        supplierId: selectedSupplier || undefined,
                        isActive: newStatus === null ? undefined : newStatus,
                        lowStock: lowStockFilter,
                      });
                    }, 0);
                  }}
                  className="glass-input text-sm"
                >
                  <option value="">Semua Status</option>
                  <option value="active">Aktif</option>
                  <option value="inactive">Nonaktif</option>
                </select>
              </div>

              {/* Low Stock Filter */}
              <div>
                <label className="block text-xs font-medium text-stone-300 mb-1">
                  Stok
                </label>
                <label className="flex items-center gap-2 glass-input text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={lowStockFilter}
                    onChange={(e) => {
                      const newLowStock = e.target.checked;
                      setLowStockFilter(newLowStock);

                      // Trigger refresh dengan setTimeout
                      setTimeout(() => {
                        setCurrentPage(1);
                        onRefresh({
                          search,
                          page: 1,
                          categoryId: selectedCategory || undefined,
                          supplierId: selectedSupplier || undefined,
                          isActive: statusFilter === null ? undefined : statusFilter,
                          lowStock: newLowStock,
                        });
                      }, 0);
                    }}
                    className="w-4 h-4 text-[#E5484D] rounded"
                  />
                  <span>Stok Menipis</span>
                </label>
              </div>
            </div>

            {/* Reset Filters */}
            {activeFilterCount > 0 && (
              <div className="mt-3 flex justify-end">
                <button
                  onClick={handleResetFilters}
                  className="text-sm text-[#E5484D] hover:text-[#E5484D] font-semibold"
                >
                  Reset Semua Filter
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Banner mode produk dihapus */}
      {showDeleted && (
        <div className="mt-4 p-3 rounded-lg bg-amber-500/10 border border-amber-500/25 text-sm text-amber-300 flex items-center justify-between gap-3">
          <span>
            Menampilkan produk yang sudah dihapus. Klik tombol pulihkan
            untuk mengembalikan produk ke daftar.
          </span>
          <button
            onClick={() => handleToggleDeleted(false)}
            className="font-semibold text-amber-300 hover:text-amber-300 whitespace-nowrap"
          >
            Kembali ke daftar produk
          </button>
        </div>
      )}

      {/* Table */}
      <div className="glass-card overflow-hidden bg-white/15 border-white/10">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="bg-white/5 border-b border-white/10">
                <th className="px-4 py-3 text-left text-[11px] font-semibold text-stone-400 uppercase tracking-wider">
                  Produk
                </th>
                <th className="px-4 py-3 text-left text-[11px] font-semibold text-stone-400 uppercase tracking-wider">
                  Kategori
                </th>
                <th className="px-4 py-3 text-left text-[11px] font-semibold text-stone-400 uppercase tracking-wider">
                  Satuan & Harga
                </th>
                <th className="px-4 py-3 text-center text-[11px] font-semibold text-stone-400 uppercase tracking-wider">
                  Stok
                </th>
                <th className="px-4 py-3 text-center text-[11px] font-semibold text-stone-400 uppercase tracking-wider">
                  Status
                </th>
                <th className="px-4 py-3 text-center text-[11px] font-semibold text-stone-400 uppercase tracking-wider">
                  Aksi
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {(showDeleted ? deletedProducts : products).length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center">
                    <div className="flex flex-col items-center justify-center text-stone-400">
                      <Search className="w-12 h-12 mb-3 text-stone-300" />
                      <p className="text-lg font-semibold">Tidak ada produk</p>
                      <p className="text-sm">
                        {loadingDeleted
                          ? "Memuat produk yang dihapus..."
                          : showDeleted
                            ? "Belum ada produk yang dihapus"
                            : search || activeFilterCount > 0
                              ? "Coba ubah filter pencarian"
                              : "Belum ada produk yang ditambahkan"}
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                (showDeleted ? deletedProducts : products).map((product) => (
                  <tr
                    key={product.id}
                    className="hover:bg-white/5 transition-colors"
                  >
                    {/* Product Info */}
                    <td className="px-4 py-4">
                      <div className="flex items-center gap-3">
                        <ProductImageDisplay
                          images={product.productImages}
                          productName={product.name}
                          variant="thumbnail"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold text-stone-100 truncate" title={product.name}>
                            {product.name}
                          </p>
                          <div className="flex items-center gap-2 mt-1">
                            <span className="text-xs font-mono text-stone-400 bg-white/10 px-2 py-0.5 rounded">
                              {product.code}
                            </span>
                            {product.barcode && (
                              <span className="text-xs text-stone-400">
                                | {product.barcode}
                              </span>
                            )}
                          </div>
                          {product.supplier && (
                            <p className="text-xs text-stone-400 mt-1">
                              Supplier: {product.supplier.name}
                            </p>
                          )}
                          {showDeleted && product.deletedAt && (
                            <p className="text-xs text-amber-300 mt-1">
                              Dihapus: {new Date(product.deletedAt).toLocaleDateString("id-ID", {
                                day: "numeric",
                                month: "short",
                                year: "numeric",
                              })}
                            </p>
                          )}
                        </div>
                      </div>
                    </td>

                    {/* Category */}
                    <td className="px-4 py-4">
                      <div>
                        <p className="text-sm font-semibold text-stone-100">
                          {product.category.name}
                        </p>
                        {product.subCategory && (
                          <p className="text-xs text-stone-400 mt-0.5">
                            {product.subCategory.name}
                          </p>
                        )}
                      </div>
                    </td>

                    {/* Units & Prices */}
                    <td className="px-4 py-4">
                      <ProductUnitDisplay
                        units={product.productUnits}
                        variant="compact"
                      />
                    </td>

                    {/* Stock */}
                    <td className="px-4 py-4 text-center">
                      <div className="flex flex-col items-center gap-1">
                        <span className="text-lg font-bold text-stone-100">
                          {product.currentStock}
                        </span>
                        <ProductStockBadge
                          currentStock={product.currentStock}
                          minStock={product.minStock}
                          size="sm"
                        />
                        <span className="text-xs text-stone-400">
                          Min: {product.minStock}
                        </span>
                      </div>
                    </td>

                    {/* Status */}
                    <td className="px-4 py-4 text-center">
                      {showDeleted ? (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-red-500/15 text-red-300">
                          <Trash2 className="w-3 h-3" />
                          <span>Dihapus</span>
                        </span>
                      ) : !canEditProduct ? (
                        <span className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] rounded-lg text-xs font-semibold ${product.isActive ? "bg-green-500/15 text-green-300" : "bg-white/10 text-stone-300"}`}>
                          <Power className="w-3 h-3" />
                          <span>{product.isActive ? "Aktif" : "Nonaktif"}</span>
                        </span>
                      ) : (
                        <button
                          onClick={() => handleToggleStatus(product)}
                          disabled={togglingStatus === product.id}
                          aria-label={
                            confirmingToggleId === product.id
                              ? `Ketuk lagi untuk ${product.isActive ? "menonaktifkan" : "mengaktifkan"} ${product.name}`
                              : `${product.isActive ? "Nonaktifkan" : "Aktifkan"} ${product.name}`
                          }
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] rounded-lg text-xs font-semibold transition-all ${
                            confirmingToggleId === product.id
                              ? "bg-red-600 text-white"
                              : product.isActive
                                ? "bg-green-500/15 text-green-300 hover:bg-green-500/20"
                                : "bg-white/10 text-stone-300 hover:bg-white/15"
                          } ${togglingStatus === product.id ? "opacity-50 cursor-not-allowed" : ""}`}
                        >
                          <Power className="w-3 h-3" />
                          <span>
                            {confirmingToggleId === product.id
                              ? "Yakin?"
                              : product.isActive
                                ? "Aktif"
                                : "Nonaktif"}
                          </span>
                        </button>
                      )}
                    </td>

                    {/* Actions */}
                    <td className="px-4 py-4">
                      {showDeleted ? (
                        <div className="flex items-center justify-center gap-1">
                          {canDeleteProduct && (
                          <button
                            onClick={() => handleRestore(product)}
                            disabled={restoringId === product.id}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500/15 text-amber-300 hover:bg-amber-500/20 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                            aria-label="Pulihkan produk ke daftar"
                            title="Pulihkan produk ke daftar"
                          >
                            <RotateCcw className="w-4 h-4" />
                            <span>{restoringId === product.id ? "Memulihkan..." : "Pulihkan"}</span>
                          </button>
                          )}
                        </div>
                      ) : (
                        <div className="flex items-center justify-center gap-1">
                          <button
                            onClick={() => onView(product)}
                            className="p-2 rounded-lg hover:bg-white/10 transition-colors group"
                            aria-label="Lihat Detail"
                            title="Lihat Detail"
                          >
                            <Eye className="w-4 h-4 text-stone-400 group-hover:scale-110 transition-transform" />
                          </button>
                          {canEditProduct && (
                          <button
                            onClick={() => onEdit(product)}
                            className="p-2 rounded-lg hover:bg-white/10 transition-colors group"
                            aria-label="Edit"
                            title="Edit"
                          >
                            <Edit2 className="w-4 h-4 text-stone-400 group-hover:scale-110 transition-transform" />
                          </button>
                          )}
                          {canDeleteProduct && (
                          <button
                            onClick={() => setDeleteProduct(product)}
                            disabled={
                              product._count.saleItems > 0 ||
                              product._count.purchaseItems > 0
                            }
                            className={`p-2 rounded-lg transition-colors group ${product._count.saleItems > 0 ||
                              product._count.purchaseItems > 0
                              ? "opacity-50 cursor-not-allowed"
                              : "hover:bg-red-500/10"
                              }`}
                            title={
                              product._count.saleItems > 0 ||
                                product._count.purchaseItems > 0
                                ? "Tidak dapat dihapus (ada transaksi terkait)"
                                : "Hapus"
                            }
                          >
                            <Trash2
                              className={`w-4 h-4 ${product._count.saleItems > 0 ||
                                product._count.purchaseItems > 0
                                ? "text-stone-400"
                                : "text-red-300 group-hover:scale-110 transition-transform"
                                }`}
                            />
                          </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination (hanya untuk daftar normal, bukan mode produk dihapus) */}
        {!showDeleted && totalPages > 1 && (
          <div className="px-4 py-3 border-t border-white/10 bg-white/5">
            <div className="flex items-center justify-between">
              <p className="text-sm text-stone-300">
                Menampilkan <span className="font-semibold">{products.length}</span> dari{" "}
                <span className="font-semibold">{initialTotal}</span> produk
              </p>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => handlePageChange(currentPage - 1)}
                  disabled={currentPage === 1}
                  className="btn-secondary disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>

                <div className="flex items-center gap-1">
                  {Array.from({ length: totalPages }, (_, i) => i + 1).map((page) => {
                    // Show first, last, current, and adjacent pages
                    if (
                      page === 1 ||
                      page === totalPages ||
                      (page >= currentPage - 1 && page <= currentPage + 1)
                    ) {
                      return (
                        <button
                          key={page}
                          onClick={() => handlePageChange(page)}
                          className={`px-3 py-1 rounded-lg text-sm font-semibold transition-colors ${page === currentPage
                            ? "bg-red-900 text-white"
                            : "bg-white/10 text-stone-200 hover:bg-white/15 border border-white/15"
                            }`}
                        >
                          {page}
                        </button>
                      );
                    } else if (
                      page === currentPage - 2 ||
                      page === currentPage + 2
                    ) {
                      return (
                        <span key={page} className="px-2 text-stone-400">
                          ...
                        </span>
                      );
                    }
                    return null;
                  })}
                </div>

                <button
                  onClick={() => handlePageChange(currentPage + 1)}
                  disabled={currentPage === totalPages}
                  className="btn-secondary disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Delete Dialog */}
      {deleteProduct && (
        <DeleteProductDialog
          product={{
            id: deleteProduct.id,
            code: deleteProduct.code,
            name: deleteProduct.name,
          }}
          onClose={() => setDeleteProduct(null)}
          onSuccess={(message) => {
            onSuccess(message);
            setDeleteProduct(null);
            // Remove from local state
            setProducts(prev => prev.filter(p => p.id !== deleteProduct.id));
          }}
          onError={onError}
        />
      )}
    </div>
  );
}