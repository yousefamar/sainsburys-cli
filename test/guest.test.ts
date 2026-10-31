import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ensureLoggedIn, isGuest } from "../src/api/customer.js";
import { AuthError, GroceriesClient } from "../src/client/http.js";
import { fakeSession, makeFakeFetch } from "./_helpers.js";

const baseUrl = "https://www.sainsburys.co.uk";
const guest = { status: 200, body: { user_id: "-1002", email: "", is_registered: false } };
const member = { status: 200, body: { user_id: "123456789", email: "a@b.c", is_registered: true } };

describe("isGuest", () => {
  it("treats -1002, empty and missing user_id as guest", () => {
    assert.equal(isGuest({ user_id: "-1002" }), true);
    assert.equal(isGuest({ user_id: "" }), true);
    assert.equal(isGuest({} as { user_id: string }), true);
    assert.equal(isGuest({ user_id: "123456789" }), false);
  });
});

describe("ensureLoggedIn", () => {
  it("does nothing for a logged-in customer", async () => {
    const { fetch, calls } = makeFakeFetch([member]);
    let reauthCalls = 0;
    const c = new GroceriesClient({
      session: fakeSession(),
      baseUrl,
      fetchImpl: fetch,
      reauth: async () => {
        reauthCalls++;
        return fakeSession();
      },
    });
    await ensureLoggedIn(c);
    assert.equal(reauthCalls, 0);
    assert.equal(calls.length, 1);
  });

  it("re-logs in when the profile answers as a guest, and uses the new session", async () => {
    const { fetch, calls } = makeFakeFetch([guest, member]);
    const c = new GroceriesClient({
      session: fakeSession(),
      baseUrl,
      fetchImpl: fetch,
      reauth: async () => fakeSession({ wcauthtoken: "newtoken" }),
    });
    await ensureLoggedIn(c);
    assert.equal(calls.length, 2);
    assert.equal(calls[1]?.headers["wcauthtoken"], "newtoken");
    assert.equal(c.getSession().wcauthtoken, "newtoken");
  });

  it("throws AuthError when still a guest after re-login", async () => {
    const { fetch } = makeFakeFetch([guest, guest]);
    const c = new GroceriesClient({
      session: fakeSession(),
      baseUrl,
      fetchImpl: fetch,
      reauth: async () => fakeSession(),
    });
    await assert.rejects(() => ensureLoggedIn(c), AuthError);
  });

  it("throws AuthError for a guest when reauth is disabled", async () => {
    const { fetch } = makeFakeFetch([guest]);
    const c = new GroceriesClient({ session: fakeSession(), baseUrl, fetchImpl: fetch });
    await assert.rejects(
      () => ensureLoggedIn(c),
      (err: unknown) => err instanceof AuthError && /guest/.test((err as Error).message),
    );
  });

  it("warns and carries on when the profile endpoint is failing", async () => {
    const { fetch } = makeFakeFetch([{ status: 500, body: {} }]);
    const c = new GroceriesClient({ session: fakeSession(), baseUrl, fetchImpl: fetch });
    const warnings: string[] = [];
    await ensureLoggedIn(c, (m) => warnings.push(m));
    assert.equal(warnings.length, 1);
    assert.match(warnings[0] ?? "", /could not verify/);
  });
});
