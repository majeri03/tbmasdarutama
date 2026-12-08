import { describe, it, expect } from "vitest";
import { hashIdempotencyPayload, stableStringify } from "./idempotency-hash";

describe("hashIdempotencyPayload", () => {
  it("urutan kunci objek tidak memengaruhi hash (retry dengan urutan beda = sama)", () => {
    expect(
      hashIdempotencyPayload({ a: 1, b: { x: 1, y: 2 } })
    ).toBe(hashIdempotencyPayload({ b: { y: 2, x: 1 }, a: 1 }));
  });
  it("isi berbeda -> hash berbeda", () => {
    expect(hashIdempotencyPayload({ amount: 100 })).not.toBe(
      hashIdempotencyPayload({ amount: 101 })
    );
    expect(hashIdempotencyPayload([1, 2])).not.toBe(
      hashIdempotencyPayload([2, 1])
    );
  });
  it("undefined diabaikan seperti JSON.stringify", () => {
    expect(stableStringify({ a: 1, b: undefined })).toBe('{"a":1}');
    expect(hashIdempotencyPayload({ a: 1, b: undefined })).toBe(
      hashIdempotencyPayload({ a: 1 })
    );
  });
  it("hash stabil & format hex 64 karakter (SHA-256)", () => {
    const h = hashIdempotencyPayload({ productId: "p1", quantity: 2 });
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(hashIdempotencyPayload({ productId: "p1", quantity: 2 })).toBe(h);
  });
  it("null, angka, string, dan array bersarang konsisten", () => {
    expect(stableStringify(null)).toBe("null");
    expect(stableStringify([1, { b: 2, a: 1 }])).toBe('[1,{"a":1,"b":2}]');
  });
});
