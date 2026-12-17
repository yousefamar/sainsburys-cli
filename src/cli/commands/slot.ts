import { Command } from "commander";
import { getBasket } from "../../api/basket.js";
import { getSlotReservation } from "../../api/customer.js";
import { searchCollectionLocations } from "../../api/location.js";
import { bookSlot, isCollection, listSlots, type AvailableSlot } from "../../api/slot.js";
import { buildContext } from "../context.js";
import { exitCodeFor, formatMoney, printData, printError, shortDate } from "../output.js";

function renderSlot(s: AvailableSlot): string {
  const time = `${shortDate(s.start_time)} → ${shortDate(s.end_time)}`;
  const flags = [
    s.is_available === false ? "oos" : "",
    s.is_booked_by_customer ? "booked" : "",
    s.is_green ? "green" : "",
    s.is_same_day ? "same-day" : "",
    s.slot_type === "saver_slot" ? "saver" : "1hr",
  ]
    .filter(Boolean)
    .join(",");
  return `${time}  ${formatMoney(s.price).padStart(7)}  ${flags.padEnd(22)}  key=${s.booking_key.slice(0, 14)}…`;
}

export function slotCommand(): Command {
  const cmd = new Command("slot").description(
    "List, book, and change delivery and Click & Collect slots.",
  );

  cmd
    .command("current")
    .description("Show the active slot reservation (or the slot on the active order).")
    .option("--order-uid <id>", "Look up the reservation bound to a specific order")
    .action(async (opts: { orderUid?: string }, cmdRef) => {
      try {
        const c = await buildContext(cmdRef);
        const r = await getSlotReservation(c.client, opts.orderUid);
        if (!r) {
          printData(c, { reserved: false }, () => "no slot reservation");
          return;
        }
        printData(c, r, () =>
          [
            `slot:        ${shortDate(r.slot?.start_time)} → ${shortDate(r.slot?.end_time)}`,
            `type:        ${r.reservation_type} / ${r.slot?.slot_type ?? "-"}`,
            `price:       ${formatMoney(r.slot?.price)}`,
            `held until:  ${shortDate(r.reserved_until)}`,
            `store:       ${r.store_identifier ?? "-"}`,
            ...(r.click_and_collect_location
              ? [
                  `collect at:  ${r.click_and_collect_location.name ?? "?"} (uid ${r.click_and_collect_location.location_uid ?? "?"}, ${r.click_and_collect_location.postcode ?? "?"})`,
                ]
              : []),
          ].join("\n"),
        );
      } catch (err) {
        printError(err);
        process.exit(exitCodeFor(err));
      }
    });

  cmd
    .command("stores")
    .description("Find Click & Collect points near a postcode (default: the account's).")
    .option("-p, --postcode <postcode>", "Search from this postcode")
    .option("--page <n>", "Results page (10 per page)", (v) => Number(v), 1)
    .action(async (opts: { postcode?: string; page: number }, cmdRef) => {
      try {
        const c = await buildContext(cmdRef);
        const postcode = opts.postcode ?? (await getSlotReservation(c.client))?.postcode;
        if (!postcode) throw new Error("no postcode on the account; pass --postcode");
        const r = await searchCollectionLocations(c.client, { postcode, pageNumber: opts.page });
        printData(c, r, () => {
          const page = r.controls?.page;
          const lines = (r.locations ?? []).map(
            (l) =>
              `${l.location_uid.padStart(5)}  ${l.name.padEnd(30)} ${l.store_number.padEnd(5)}  ${l.postcode.padEnd(9)} ${String(l.distance ?? "?").padStart(5)} mi${l.is_available === false ? "  unavailable" : ""}`,
          );
          return [
            `Click & Collect near ${postcode} (page ${page?.active ?? opts.page} of ${page?.last ?? "?"})`,
            `  uid  name                           store  postcode   distance`,
            ...lines,
            `\nslots: sainsburys slot list --collect <uid>`,
          ].join("\n");
        });
      } catch (err) {
        printError(err);
        process.exit(exitCodeFor(err));
      }
    });

  cmd
    .command("list")
    .description("List available delivery slots, or Click & Collect slots with --collect <uid>.")
    .option("-w, --week <n>", "Week number (1=this week, 2=next, ...)", (v) => Number(v), 1)
    .option("--slot-booked", "Pass slot_booked=true when reading basket SKUs.")
    .option(
      "--collect <location-uid>",
      "Click & Collect slots at this collection point (uid from `slot stores`)",
    )
    .option("--type <t>", "DELIVERY | COLLECTION (COLLECTION needs --collect)", "DELIVERY")
    .action(
      async (
        opts: { week: number; slotBooked?: boolean; type: string; collect?: string },
        cmdRef,
      ) => {
        try {
          const collection = !!opts.collect || isCollection(opts.type);
          if (collection && !opts.collect) {
            // Without location_uid the BFF silently answers with DELIVERY slots.
            throw new Error(
              "collection needs a collection point: run `sainsburys slot stores`, then `slot list --collect <uid>`",
            );
          }
          const c = await buildContext(cmdRef);
          // product_uids gates per-line availability. The SPA itself sends [] from the
          // slot pages and the BFF accepts it (verified 2026-12-17), so an empty or
          // unreadable basket is fine.
          let productUids: string[] = [];
          try {
            const basket = await getBasket(c.client, {
              storeNumber: c.storeNumber,
              slotBooked: !!opts.slotBooked,
            });
            productUids = basket.items
              .map((i) => i.product?.product_uid ?? i.product_uid)
              .filter((x): x is string => Boolean(x));
          } catch {
            productUids = [];
          }
          // The SPA sends the reservation's store_identifier (the account's home store);
          // the BFF answers with the store that actually serves the slots.
          const explicitStore = cmdRef.optsWithGlobals().store as string | undefined;
          const storeIdentifier =
            explicitStore ?? (await getSlotReservation(c.client))?.store_identifier ?? c.storeNumber;
          const result = await listSlots(c.client, {
            weekNumber: opts.week,
            storeIdentifier,
            productUids,
            slotType: collection ? "CLICK_AND_COLLECT" : "DELIVERY",
            locationUid: opts.collect,
          });
          const out = collection
            ? { ...result, location_uid: opts.collect, slot_type_requested: "CLICK_AND_COLLECT" }
            : result;
          printData(c, out, () => {
            const slots = result.slots ?? [];
            if (slots.length === 0) return "(no slots returned)";
            // Group by date for readability.
            const byDay = new Map<string, typeof slots>();
            for (const s of slots) {
              const day = s.start_time.slice(0, 10);
              const arr = byDay.get(day) ?? [];
              arr.push(s);
              byDay.set(day, arr);
            }
            const lines: string[] = [
              collection
                ? `Click & Collect at location ${opts.collect}, store ${result.store_identifier}`
                : `Delivery to ${result.postcode ?? "?"}, store ${result.store_identifier}`,
              `book: sainsburys --store ${result.store_identifier} slot book "<full booking_key from --json>" <start_time>`,
            ];
            for (const [day, ss] of byDay) {
              lines.push(`\n${day}  (${ss.length} slots, ${ss.filter((s) => s.is_available).length} available)`);
              for (const s of ss) lines.push(`  ${renderSlot(s)}`);
            }
            return lines.join("\n");
          });
        } catch (err) {
          printError(err);
          process.exit(exitCodeFor(err));
        }
      },
    );

  cmd
    .command("book <booking-key> <slot-datetime>")
    .description(
      "Reserve a slot by its booking_key (from `slot list --json`). slot-datetime is ISO-8601 like 2026-05-26T13:00:00Z. Pass the store `slot list` printed via the global --store (collection: the collection store).",
    )
    .option(
      "--changes-confirmed",
      "Set changes_confirmed=true (used when re-booking on an amend).",
      false,
    )
    .action(
      async (
        bookingKey: string,
        slotDatetime: string,
        opts: { changesConfirmed: boolean },
        cmdRef,
      ) => {
        try {
          const c = await buildContext(cmdRef);
          await bookSlot(c.client, {
            bookingKey,
            newSlotDate: slotDatetime,
            newStoreNumber: c.storeNumber,
            changesConfirmed: opts.changesConfirmed,
          });
          printData(
            c,
            { ok: true, new_slot_date: slotDatetime },
            () => `Slot reserved: ${slotDatetime}`,
          );
        } catch (err) {
          printError(err);
          process.exit(exitCodeFor(err));
        }
      },
    );

  return cmd;
}
