import { describe, it, expect, vi } from "vitest";

import { updateVehicleLocationThrottled } from "./fleet-location";

/** Fake fleetVehicle yang memodelkan updateMany ATOMIK: cek syarat
 *  (isActive + interval) dan tulis dalam satu langkah sinkron, dengan
 *  yield sesudahnya supaya panggilan bersamaan benar-benar bersaing. */
function makeFleetStore(opts: {
  isActive?: boolean;
  lastLocationAt?: Date | null;
} = {}) {
  const isActive = opts.isActive ?? true;
  let lastLocationAt: Date | null = opts.lastLocationAt ?? null;
  let writes = 0;
  return {
    get lastLocationAt() {
      return lastLocationAt;
    },
    get writes() {
      return writes;
    },
    client: {
      fleetVehicle: {
        updateMany: vi.fn(
          async (args: {
            where: {
              id: string;
              isActive: boolean;
              OR: Array<{ lastLocationAt: null } | { lastLocationAt: { lte: Date } }>;
            };
            data: { lastLocationAt: Date };
          }) => {
            const threshold = (
              args.where.OR[1] as { lastLocationAt: { lte: Date } }
            ).lastLocationAt.lte;
            const slotFree =
              isActive &&
              (lastLocationAt === null || lastLocationAt.getTime() <= threshold.getTime());
            if (slotFree) {
              lastLocationAt = args.data.lastLocationAt;
              writes += 1;
            }
            await Promise.resolve();
            return { count: slotFree ? 1 : 0 };
          }
        ),
        findUnique: vi.fn(async () => (isActive === undefined ? null : { isActive })),
      },
    },
  };
}

const NOW = new Date("2026-12-07T13:00:00Z");

describe("updateVehicleLocationThrottled (Round 2 P5f, WEB-SEC-09)", () => {
  it("lokasi pertama (belum pernah) -> updated", async () => {
    const store = makeFleetStore({ lastLocationAt: null });
    const result = await updateVehicleLocationThrottled(store.client as never, {
      vehicleId: "v1",
      latitude: -5.1,
      longitude: 119.4,
      address: null,
      locationAt: NOW,
      minIntervalMs: 10_000,
      now: NOW,
    });
    expect(result).toBe("updated");
    expect(store.writes).toBe(1);
  });

  it("kiriman kedua dalam 10 detik -> too-fast, tidak menulis", async () => {
    const store = makeFleetStore({ lastLocationAt: NOW });
    const result = await updateVehicleLocationThrottled(store.client as never, {
      vehicleId: "v1",
      latitude: -5.1,
      longitude: 119.4,
      address: null,
      locationAt: new Date(NOW.getTime() + 5_000),
      minIntervalMs: 10_000,
      now: new Date(NOW.getTime() + 5_000),
    });
    expect(result).toBe("too-fast");
    expect(store.writes).toBe(0);
  });

  it("kiriman sesudah 10 detik -> updated", async () => {
    const store = makeFleetStore({ lastLocationAt: NOW });
    const result = await updateVehicleLocationThrottled(store.client as never, {
      vehicleId: "v1",
      latitude: -5.1,
      longitude: 119.4,
      address: null,
      locationAt: new Date(NOW.getTime() + 11_000),
      minIntervalMs: 10_000,
      now: new Date(NOW.getTime() + 11_000),
    });
    expect(result).toBe("updated");
    expect(store.writes).toBe(1);
  });

  it("kendaraan nonaktif -> not-found", async () => {
    const store = makeFleetStore({ isActive: false, lastLocationAt: null });
    const result = await updateVehicleLocationThrottled(store.client as never, {
      vehicleId: "v1",
      latitude: -5.1,
      longitude: 119.4,
      address: null,
      locationAt: NOW,
      minIntervalMs: 10_000,
      now: NOW,
    });
    expect(result).toBe("not-found");
    expect(store.writes).toBe(0);
  });

  it("2 kiriman BERSAMAAN -> hanya 1 yang menulis", async () => {
    const store = makeFleetStore({ lastLocationAt: new Date(NOW.getTime() - 20_000) });
    const args = {
      vehicleId: "v1",
      latitude: -5.1,
      longitude: 119.4,
      address: null,
      locationAt: NOW,
      minIntervalMs: 10_000,
      now: NOW,
    };
    const results = await Promise.all([
      updateVehicleLocationThrottled(store.client as never, args),
      updateVehicleLocationThrottled(store.client as never, args),
    ]);
    expect(results.filter((r) => r === "updated")).toHaveLength(1);
    expect(results.filter((r) => r === "too-fast")).toHaveLength(1);
    expect(store.writes).toBe(1);
  });
});
