import { auth } from "@/lib/auth";
import { hasPermission } from "@/lib/utils/role";
import { CustomerDebtClient } from "./_components/CustomerDebtClient";

export const metadata = {
  title: "Piutang Customer | TB Masdar Utama",
  description: "Kelola piutang customer",
};

export default async function CustomerDebtsPage() {
  // Tombol hapus piutang hanya untuk ADMIN+ — KASIR tetap boleh
  // membaca piutang dan mencatat pembayaran. Boolean ini hanya
  // mengatur tampilan; gerbang server di deleteCustomerDebt yang
  // menentukan.
  const session = await auth();
  return (
    <div className="p-6">
      <div className="mb-6">
        <h1 className="text-3xl font-semibold tracking-tight text-stone-100">Piutang Customer</h1>
        <p className="text-stone-400 mt-2">
          Kelola dan monitor piutang pelanggan
        </p>
      </div>

      <CustomerDebtClient
        canDeleteCustomerDebt={hasPermission(session, "DELETE_CUSTOMER_DEBT")}
      />
    </div>
  );
}
