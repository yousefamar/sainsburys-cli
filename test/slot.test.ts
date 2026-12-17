import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { GroceriesClient } from "../src/client/http.js";
import { searchCollectionLocations } from "../src/api/location.js";
import { bookSlot, isCollection, listSlots } from "../src/api/slot.js";
import { fakeSession, makeFakeFetch } from "./_helpers.js";

const baseUrl = "https://www.sainsburys.co.uk";

function clientWith(responses: Parameters<typeof makeFakeFetch>[0]) {
  const { fetch, calls } = makeFakeFetch(responses);
  const c = new GroceriesClient({ session: fakeSession(), baseUrl, fetchImpl: fetch });
  return { c, calls };
}

describe("slot api", () => {
  it("listSlots POSTs the canonical body shape", async () => {
    const { c, calls } = clientWith([{ status: 200, body: { days: [] } }]);
    await listSlots(c, {
      weekNumber: 1,
      storeIdentifier: "2168",
      productUids: ["7457282", "9126"],
    });
    assert.equal(calls[0]!.method, "POST");
    assert.equal(
      new URL(calls[0]!.url).pathname,
      "/groceries-api/gol-services/slot/v2/slots",
    );
    // The endpoint is a POST-shaped GET; without the override header the BFF returns 400.
    assert.equal(calls[0]!.headers["x-http-method-override"], "GET");
    const body = JSON.parse(calls[0]!.body!);
    assert.deepEqual(body, {
      week_number: 1,
      slot_type: "DELIVERY",
      product_uids: ["7457282", "9126"],
      is_slot_locked: false,
      store_identifier: "2168",
      delivery_type: ["1hour"],
    });
  });

  it("bookSlot POSTs booking_key + new_slot_date + new_store_number", async () => {
    const { c, calls } = clientWith([{ status: 200, body: null }]);
    await bookSlot(c, {
      bookingKey: "abc==",
      newSlotDate: "2026-05-26T13:00:00Z",
      newStoreNumber: "2168",
    });
    assert.equal(calls[0]!.method, "POST");
    assert.equal(
      new URL(calls[0]!.url).pathname,
      "/groceries-api/gol-services/slot/v1/slot/reservation",
    );
    const body = JSON.parse(calls[0]!.body!);
    assert.deepEqual(body, {
      booking_key: "abc==",
      changes_confirmed: false,
      new_slot_date: "2026-05-26T13:00:00Z",
      new_store_number: "2168",
    });
  });

  it("listSlots sends CLICK_AND_COLLECT + location_uid and no delivery_type for collection", async () => {
    const { c, calls } = clientWith([{ status: 200, body: { slots: [] } }]);
    await listSlots(c, {
      storeIdentifier: "2168",
      productUids: [],
      slotType: "COLLECTION",
      locationUid: "123",
    });
    // Captured from the SPA's /gol-ui/click-and-collect/book on 2026-12-17.
    assert.deepEqual(JSON.parse(calls[0]!.body!), {
      week_number: 1,
      slot_type: "CLICK_AND_COLLECT",
      product_uids: [],
      is_slot_locked: false,
      store_identifier: "2168",
      location_uid: "123",
    });
  });

  it("listSlots refuses collection without a location (the BFF would answer with delivery slots)", async () => {
    const { c, calls } = clientWith([]);
    await assert.rejects(
      listSlots(c, { storeIdentifier: "2168", productUids: [], slotType: "CLICK_AND_COLLECT" }),
      /locationUid/,
    );
    assert.equal(calls.length, 0);
  });

  it("isCollection accepts the spellings people type", () => {
    for (const t of ["COLLECTION", "collection", "CLICK_AND_COLLECT", "click-and-collect", "cnc"]) {
      assert.equal(isCollection(t), true, t);
    }
    for (const t of ["DELIVERY", "", undefined]) assert.equal(isCollection(t), false, String(t));
  });

  it("searchCollectionLocations GETs by postcode with paging", async () => {
    const { c, calls } = clientWith([
      { status: 200, body: { controls: {}, locations: [{ location_uid: "123", name: "Example Store", store_number: "2168", postcode: "AB4 1XY" }] } },
    ]);
    const r = await searchCollectionLocations(c, { postcode: "AB1 2CD", pageNumber: 2 });
    const u = new URL(calls[0]!.url);
    assert.equal(calls[0]!.method, "GET");
    assert.equal(u.pathname, "/groceries-api/gol-services/location/v1/location/click-and-collect");
    assert.equal(u.searchParams.get("postcode"), "AB1 2CD");
    assert.equal(u.searchParams.get("page_number"), "2");
    assert.equal(u.searchParams.get("page_size"), "10");
    assert.equal(r.locations[0]!.store_number, "2168");
  });
});
