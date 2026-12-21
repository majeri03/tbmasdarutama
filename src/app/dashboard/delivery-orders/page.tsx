import { Metadata } from "next";
import { auth } from "@/lib/auth";
import { hasPermission } from "@/lib/utils/role";
import { DeliveryOrderClient } from "./_components/DeliveryOrderClient";

export const metadata: Metadata = {
  title: "Surat Jalan | TB Masdar Utama",
  description: "Kelola surat jalan dan tracking pengiriman",
};

export default async function DeliveryOrdersPage() {
  // UI jujur (12 Des 2026): tombol/opsi yang ditolak server untuk
  // KASIR (Edit/Hapus DO, status DELIVERED/CANCELLED) tidak lagi
  // ditampilkan ke KASIR — dulu tampil tapi submit-nya ditolak,
  // terlihat seperti "kasir bisa edit". Gerbang server tetap yang
  // menentukan; boolean ini hanya mengatur tampilan. Akses baca
  // KASIR tidak berubah (keputusan pemilik 22 Nov 2026).
  const session = await auth();
  return (
    <DeliveryOrderClient
      canEditDeliveryOrder={hasPermission(session, "EDIT_DELIVERY_ORDER")}
      canDeleteDeliveryOrder={hasPermission(session, "DELETE_DELIVERY_ORDER")}
      canConfirmDeliveryOrder={hasPermission(session, "CONFIRM_DELIVERY_ORDER")}
      canCancelDeliveryOrder={hasPermission(session, "CANCEL_DELIVERY_ORDER")}
      canDeleteDeliveryPhoto={hasPermission(session, "DELETE_DELIVERY_PHOTO")}
    />
  );
}
