/**
 * Round 2 P5 (f, WEB-SEC-09) — throttle GPS armada yang atomik.
 *
 * Masalah lama: route membaca `vehicle.lastLocationAt`, mengecek
 * interval 10 detik, lalu `update` tanpa syarat — dua request bersamaan
 * sama-sama lolos cek dan sama-sama menulis (throttle bisa dilewati).
 *
 * `updateVehicleLocationThrottled` menulis lokasi HANYA bila slot
 * tersedia, dalam SATU `updateMany` bersyarat:
 * `where: { id, isActive: true, OR: [{ lastLocationAt: null },
 * { lastLocationAt: { lte: now - minIntervalMs } }] }` + cek `count`.
 * Request yang kalah lomba mendapat "too-fast" (429), bukan menulis.
 */

export type FleetVehicleClient = {
  fleetVehicle: {
    updateMany: (args: {
      where: {
        id: string;
        isActive: boolean;
        OR: Array<{ lastLocationAt: null } | { lastLocationAt: { lte: Date } }>;
      };
      data: {
        latitude: number;
        longitude: number;
        address: string | null;
        lastLocationAt: Date;
      };
    }) => Promise<{ count: number }>;
    findUnique: (args: {
      where: { id: string };
      select: { isActive: true };
    }) => Promise<{ isActive: boolean } | null>;
  };
};

export async function updateVehicleLocationThrottled(
  client: FleetVehicleClient,
  args: {
    vehicleId: string;
    latitude: number;
    longitude: number;
    /** Alamat yang sudah diselesaikan pemanggil (address baru atau alamat lama). */
    address: string | null;
    locationAt: Date;
    minIntervalMs: number;
    now?: Date;
  }
): Promise<"updated" | "too-fast" | "not-found"> {
  const now = args.now ?? new Date();
  const threshold = new Date(now.getTime() - args.minIntervalMs);
  const updated = await client.fleetVehicle.updateMany({
    where: {
      id: args.vehicleId,
      isActive: true,
      OR: [{ lastLocationAt: null }, { lastLocationAt: { lte: threshold } }],
    },
    data: {
      latitude: args.latitude,
      longitude: args.longitude,
      address: args.address,
      lastLocationAt: args.locationAt,
    },
  });
  if (updated.count > 0) return "updated";
  // count 0 = slot tidak tersedia ATAU kendaraan tidak ada/nonaktif.
  // Bedakan supaya pesannya tepat (404 vs 429).
  const current = await client.fleetVehicle.findUnique({
    where: { id: args.vehicleId },
    select: { isActive: true },
  });
  if (!current || !current.isActive) return "not-found";
  return "too-fast";
}
