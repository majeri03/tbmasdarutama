import { describe, it, expect } from "vitest";
import { resolveIntentKey, newIdempotencyKey } from "./idempotency-intent";

describe("resolveIntentKey", () => {
  it("payload sama memakai kunci yang sama (klik dobel dikenali server)", () => {
    let n = 0;
    const gen = () => `key-${++n}`;
    const first = resolveIntentKey(null, { total: 1000 }, gen);
    const second = resolveIntentKey(first, { total: 1000 }, gen);
    expect(second.key).toBe(first.key);
    expect(n).toBe(1);
  });

  it("payload berubah sesudah gagal -> kunci baru", () => {
    let n = 0;
    const gen = () => `key-${++n}`;
    const first = resolveIntentKey(null, { total: 1000 }, gen);
    const changed = resolveIntentKey(first, { total: 2000 }, gen);
    expect(changed.key).not.toBe(first.key);
  });

  it("urutan item berbeda dianggap niat berbeda", () => {
    let n = 0;
    const gen = () => `key-${++n}`;
    const a = resolveIntentKey(null, { items: [1, 2] }, gen);
    const b = resolveIntentKey(a, { items: [2, 1] }, gen);
    expect(b.key).not.toBe(a.key);
  });

  it("newIdempotencyKey menghasilkan kunci berbeda tiap panggilan", () => {
    expect(newIdempotencyKey()).not.toBe(newIdempotencyKey());
  });
});
