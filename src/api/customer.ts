import { ApiError, AuthError, type GroceriesClient } from "../client/http.js";
import type { CustomerProfile, SlotReservation } from "./types.js";

export async function getProfile(client: GroceriesClient): Promise<CustomerProfile> {
  return client.request<CustomerProfile>(
    "/groceries-api/gol-services/customer/v1/customer/profile",
  );
}

/** Guests come back as HTTP 200 with a negative user_id (-1002) and an empty email. */
export function isGuest(profile: CustomerProfile): boolean {
  return !(Number(profile.user_id) > 0);
}

/**
 * An expired session is not always a 401. `order/status` and `basket` reject it, but
 * `profile`, `order` (empty list), `order/{id}` (404) and `slot/reservation` (none)
 * answer as a guest, so an expired session reads as "no orders". Check first and
 * re-login. If the profile can't be read, warn and carry on: the check must not lock
 * out the commands that recover a wedged order.
 */
export async function ensureLoggedIn(
  client: GroceriesClient,
  warn: (msg: string) => void = () => {},
): Promise<void> {
  let profile: CustomerProfile;
  try {
    profile = await getProfile(client);
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    warn(`could not verify the session: ${err.message}`);
    return;
  }
  if (!isGuest(profile)) return;
  await client.reauthenticate(`session expired: answering as guest (user_id ${profile.user_id})`);
  const after = await getProfile(client);
  if (isGuest(after)) {
    throw new AuthError(401, `still a guest after re-login (user_id ${after.user_id})`);
  }
}

export async function getSlotReservation(
  client: GroceriesClient,
  orderUid?: string,
): Promise<SlotReservation | null> {
  const result = await client.request<SlotReservation | null | "">(
    "/groceries-api/gol-services/slot/v1/slot/reservation",
    { query: orderUid ? { order_uid: orderUid } : undefined },
  );
  if (!result || typeof result !== "object" || !("reservation_type" in result)) return null;
  return result;
}
