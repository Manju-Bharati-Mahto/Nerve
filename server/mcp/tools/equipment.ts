/* ═══════════════════════════════════════════════════════════════════════════
   TOOLS — equipment: finding it, reserving it, handing it over, getting it back

   Three different things, kept apart here because Nerve keeps them apart:

     a BOOKING   a promise of dates. Anyone with the Equipment module makes one
                 in their own name; nobody books for somebody else.
     CUSTODY     who physically has the item. Checking out and back in writes
                 an append-only ledger. A borrower may take an item for
                 themselves and bring back what they hold; only a custodian or
                 an Admin hands one to a named colleague, or takes one back
                 from somebody else.
     a REPAIR    a damage report takes the item out of service until a
                 custodian resolves it and it passes inspection. Custodians
                 and Admins only.

   Every tool sees the inventories the caller can reach in Nerve and nothing
   else: an item outside them is "not found", the same as an id nobody ever
   issued. Running the cupboard itself — registering, editing or retiring
   assets, inventories, permissions, kiosk PINs, imports, exports, inspections,
   repairs — is not here, and is not reachable with a connection's token.

   The endpoints decide. A check made in a `propose` below exists to say "no"
   one step earlier, in the route's own sentence — never to say "yes".
   ═══════════════════════════════════════════════════════════════════════════ */
import { z } from "zod/v4";
import { canBook, isCondition, isConditionDrop, UNSERVICEABLE, type ItemStatus } from "../../equipment-rules.js";
import {
  ToolRefusal, decideTool, nameOf, readTool, writeTool, zDate, zId, zLimit, zUserId,
  type AnyTool, type ToolCtx,
} from "../tooling.js";

// ── Shapes the scoped reads return (server/mediaops-mcp-equipment.ts) ───────
interface Ref { id: string; name: string | null }
interface AssetRef { id: number; tag: string; code: string | null; name: string }
interface Booking {
  id: number; status: string; starts_on: string; ends_on: string; ended: boolean;
  asset: AssetRef; booked_by: Ref | null; mine: boolean;
  project: { id: number; code: string; name: string } | null; can_cancel: boolean;
}
interface AssetDetail {
  asset: AssetRef & {
    category: string | null; inventory: string | null; condition: string; status: string; tracking: string;
    lends_to_students: boolean; verification_state: string;
  };
  custody: { holder: Ref | null; due_back: string | null; overdue_days: number; condition_at_checkout: string | null;
             loan_id: number; booking_id: number | null } | null;
  upcoming_bookings: Array<Omit<Booking, "asset">>;
  maintenance: { open_count: number };
  /** The day the checkout route judges a due date by (the database's own date). */
  checkout_today: string;
}
/** GET /equipment/availability, as the browser's booking picker reads it. */
interface Availability {
  from: string; to: string; total: number;
  items: Array<{
    id: number | string; asset_tag: string; make: string | null; model: string | null; category_name: string | null;
    status: string; condition: string; available: boolean; blocked_by: string | null;
    bookings: Array<{ id: number | string; status: string; user_id: string | null; user_name: string | null;
                      starts_at: string; ends_at: string }>;
  }>;
}

const getAsset = (ctx: ToolCtx, ref: number | string) =>
  ctx.call<AssetDetail>("GET /v1/media/mcp/equipment/assets/:ref", { params: { ref } });
const getBooking = (ctx: ToolCtx, id: number) =>
  ctx.call<{ booking: Booking }>("GET /v1/media/mcp/equipment/bookings/:id", { params: { id } });
const availability = (ctx: ToolCtx, query: Record<string, string | number | undefined>) =>
  ctx.call<Availability>("GET /v1/media/equipment/availability", { query });

const label = (a: AssetRef) => `${a.name} (${a.tag})`;
const span = (from: string, to: string) => (from === to ? `on ${from}` : `from ${from} to ${to}`);
const canManage = (ctx: ToolCtx) => ctx.me.capabilities.includes("equipment.manage");
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

// ── Nerve's own refusals, word for word ─────────────────────────────────────
/* Each is the sentence the route behind the tool answers with (mediaops-api.ts,
   equipment-rules.ts). Saying it a step early saves the person a confirmation
   that was always going to be refused; saying it in the same words means they
   hear one voice. */
const notInInventory = (a: AssetDetail["asset"]) => (a.verification_state !== "active"
  ? `This record is ${a.verification_state.replace(/_/g, " ")} and is not part of the inventory yet.` : null);
const notReservable = (a: AssetDetail["asset"]) => (a.tracking === "pooled"
  ? "This is pooled inventory, which cannot be reserved yet. Pooled reservation is a separate piece of work; reserve a serialized asset."
  : notInInventory(a) ?? (["retired", "lost"].includes(a.status) ? `This item is ${a.status} and cannot be booked.` : null));
const ONLY_CUSTODIAN_NAMES_BORROWER = "Only an Equipment Custodian or an Admin may check equipment out to somebody else.";

const zAssetRef = z.union([
  z.number().int().positive(),
  z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$/, "Use the item's numeric id, its asset tag or its internal code."),
]).describe("The item's numeric id, its asset tag (for example EQ-CAM-001) or its internal code (for example MC-0045).");
const zAssetId = zId("equipment item (from search_equipment or get_equipment)");
const CONDITION = z.enum(["excellent", "good", "fair", "poor"]);

export const equipmentTools: AnyTool[] = [
  readTool({
    name: "search_equipment",
    title: "Search equipment",
    description:
      "Find equipment by name (make or model), asset tag, internal code or category, optionally only items in one "
      + "state, only what the caller holds right now, or only what is overdue. Each result says who holds the item "
      + "(by name), when it is due back, the next booking on it and how many repairs are open. Only the inventories "
      + "the caller can reach in Nerve are searched; retired items are left out unless asked for by status.",
    input: z.object({
      q: z.string().trim().max(120).optional().describe("Part of the item's make, model, asset tag, internal code or category."),
      category: z.string().trim().max(80).optional().describe("Part of a category name, for example \"camera\"."),
      status: z.enum(["available", "checked_out", "maintenance", "lost", "retired"]).optional()
        .describe("Only items whose status is this."),
      held_by_me: z.boolean().optional().describe("Only items the caller has checked out right now."),
      overdue_only: z.boolean().optional().describe("Only items that are checked out and past their due date."),
      limit: zLimit,
    }).strict(),
    requires: ["equipment.read"], uses: ["GET /v1/media/mcp/equipment/assets"],
    run: (ctx, a) => ctx.call("GET /v1/media/mcp/equipment/assets", { query: {
      q: a.q, category: a.category, status: a.status, held_by_me: a.held_by_me, overdue_only: a.overdue_only, limit: a.limit } }),
  }),

  readTool({
    name: "get_equipment",
    title: "Open an equipment item",
    description:
      "One equipment item, by numeric id, asset tag or internal code: what it is, its condition and status, who "
      + "holds it now and when it is due back, the bookings still to come (with who made each), and any open damage "
      + "or maintenance records. Answers \"not found\" for an item outside the inventories the caller can reach.",
    input: z.object({ asset: zAssetRef }).strict(),
    requires: ["equipment.read"], uses: ["GET /v1/media/mcp/equipment/assets/:ref"],
    run: (ctx, a) => getAsset(ctx, a.asset),
  }),

  readTool({
    name: "get_equipment_availability",
    title: "Is equipment free for these dates",
    description:
      "Which equipment is free to BOOK for the whole of a date window (both ends included, at most 30 days), and for "
      + "anything that is not, the bookings in the way and who made them. Ask about one item (asset_id) or search by "
      + "text. \"Free to book\" is about reservations: an item that is checked out or in maintenance today can still "
      + "be free to book for later, so read its status as well. It is what Nerve knows now, not a hold — only "
      + "book_equipment reserves anything.",
    input: z.object({
      from: zDate("First day of the window"), to: zDate("Last day of the window"),
      asset_id: zAssetId.optional(),
      q: z.string().trim().max(80).optional().describe("Part of the item's make, model or asset tag."),
      limit: zLimit,
    }).strict(),
    requires: ["equipment.read"], uses: ["GET /v1/media/equipment/availability"],
    async run(ctx, a) {
      const r = await availability(ctx, { from: a.from, to: a.to, asset_id: a.asset_id, q: a.q, limit: a.limit ?? 25 });
      const items = r.items ?? [];
      return {
        from: r.from, to: r.to, total: r.total, truncated: r.total > items.length,
        // Shaped: the picker's own row also carries serial numbers and internal ids.
        assets: items.map((i) => ({
          id: Number(i.id), tag: i.asset_tag, name: [i.make, i.model].filter(Boolean).join(" ") || i.asset_tag,
          category: i.category_name ?? null, status: i.status, condition: i.condition,
          free_to_book: i.available === true,
          blocked_by: i.available ? null : i.blocked_by === "booking" ? "a booking in the window" : "the item's status or record",
          bookings_in_window: (i.bookings ?? []).map((b) => ({
            id: Number(b.id), status: b.status, starts_on: b.starts_at, ends_on: b.ends_at,
            booked_by: b.user_id ? { id: String(b.user_id), name: b.user_name ?? null } : null })),
        })),
      };
    },
  }),

  readTool({
    name: "list_equipment_bookings",
    title: "Equipment bookings",
    description:
      "Equipment bookings — by default the caller's own that are still to come. An Equipment Custodian or an Admin "
      + "may also list everyone's (who: \"everyone\") or one person's (who: their id); anybody else is refused that. "
      + "Filter by item, status or dates; pass include_past or a status to see finished and cancelled ones. To see "
      + "who has booked one particular item, use get_equipment or get_equipment_availability instead.",
    input: z.object({
      who: z.union([z.literal("me"), z.literal("everyone"), zUserId("the person whose bookings to list")]).optional()
        .describe("\"me\" (default), \"everyone\", or one person's id. Anything but \"me\" needs a custodian or an Admin."),
      asset_id: zAssetId.optional(),
      status: z.array(z.enum(["reserved", "active", "completed", "cancelled"])).max(4).optional(),
      include_past: z.boolean().optional().describe("Also return bookings that are over, completed or cancelled."),
      from: zDate("Only bookings that run on or after this day").optional(),
      to: zDate("Only bookings that run on or before this day").optional(),
      limit: zLimit,
    }).strict(),
    requires: ["equipment.read"], uses: ["GET /v1/media/mcp/equipment/bookings"],
    run: (ctx, a) => ctx.call("GET /v1/media/mcp/equipment/bookings", { query: {
      who: a.who, asset_id: a.asset_id, status: a.status?.join(","), include_past: a.include_past,
      from: a.from, to: a.to, limit: a.limit } }),
  }),

  readTool({
    name: "get_equipment_dashboard",
    title: "Where the equipment stands",
    description:
      "Counts for the inventories the caller can reach: how many items there are, how many are available, checked "
      + "out, reserved, in maintenance, overdue, lost or retired; the same by category; and what the caller "
      + "themselves holds, has overdue and has booked. Counts only — use search_equipment for the items behind them.",
    input: z.object({}).strict(),
    requires: ["equipment.read"], uses: ["GET /v1/media/mcp/equipment/dashboard"],
    run: (ctx) => ctx.call("GET /v1/media/mcp/equipment/dashboard"),
  }),

  writeTool({
    name: "book_equipment",
    title: "Book equipment",
    description:
      "Reserve one equipment item for a run of days (both ends included, at most 30 days), in the caller's own name "
      + "— a booking cannot be made for somebody else. Nerve refuses dates that overlap any other live booking of "
      + "that item. Optionally attach the project it is for. A booking holds the dates; it does not hand the item "
      + "over — that is checkout_equipment, on the day. Through a connected application a booking cannot start "
      + "before today.",
    input: z.object({
      asset_id: zAssetId,
      starts_on: zDate("First day the item is needed"), ends_on: zDate("Last day the item is needed"),
      project_id: zId("project the equipment is for").optional(),
    }).strict(),
    requires: ["equipment.book"],
    uses: ["GET /v1/media/mcp/equipment/assets/:ref", "GET /v1/media/equipment/availability",
           "GET /v1/media/mcp/projects/:id", "POST /v1/media/equipment/bookings"],
    async propose(ctx, a) {
      const dates = canBook(a.starts_on, a.ends_on);
      if (!dates.ok) throw new ToolRefusal(dates.message);
      /* The route itself accepts any dates, past ones included. A connected
         application is held to the present, so it cannot be used to write a
         reservation into history. */
      if (a.starts_on < ctx.today) throw new ToolRefusal("Through a connected application a booking cannot start before today.");
      const { asset, custody, maintenance } = await getAsset(ctx, a.asset_id);
      const refusal = notReservable(asset);
      if (refusal) throw new ToolRefusal(refusal);
      const row = (await availability(ctx, { from: a.starts_on, to: a.ends_on, asset_id: a.asset_id, limit: 1 }))
        .items?.find((i) => Number(i.id) === a.asset_id);
      const clash = row && !row.available ? row.bookings?.[0] : undefined;
      if (clash)
        throw new ToolRefusal("AC-7: this item is already booked for overlapping dates. "
          + `(${clash.user_name ?? "Somebody"} has it ${span(clash.starts_at, clash.ends_at)}.)`);
      /* The route stores whatever project id it is sent. Reading the project
         through the scoped endpoint first means equipment can only be filed
         against a project the caller can actually open. */
      let project: string | null = null;
      if (a.project_id) {
        const p = (await ctx.call<{ project: { name: string; code: string } }>(
          "GET /v1/media/mcp/projects/:id", { params: { id: a.project_id } })).project;
        project = `${p.name} (${p.code})`;
      }
      const me = ctx.me.user.name;
      return {
        summary: `Reserve ${label(asset)} ${span(a.starts_on, a.ends_on)}, in ${me ? `${me}'s` : "your"} name`
          + (project ? `, for the project ${project}` : "") + ".",
        details: { item: label(asset), category: asset.category, starts_on: a.starts_on, ends_on: a.ends_on,
                   booked_for: me ?? null, project },
        warnings: [
          ...(custody ? [`It is checked out to ${nameOf(custody.holder)} at the moment`
            + (custody.due_back ? `, due back ${custody.due_back}.` : ".")] : []),
          ...(asset.status === "maintenance" || maintenance.open_count > 0
            ? ["It is in maintenance at the moment. A booking does not put it back in service."] : []),
        ],
      };
    },
    async execute(ctx, a, idem) {
      const r = await ctx.call<{ booking: Record<string, unknown> }>("POST /v1/media/equipment/bookings", {
        idempotencyKey: idem(),
        body: { equipment_item_id: a.asset_id, starts_at: a.starts_on, ends_at: a.ends_on,
                ...(a.project_id ? { project_id: a.project_id } : {}) },
      });
      return { booking: { id: Number(r.booking.id), status: r.booking.status, asset_id: a.asset_id,
                          starts_on: r.booking.starts_at, ends_on: r.booking.ends_at } };
    },
  }),

  writeTool({
    name: "cancel_equipment_booking",
    title: "Cancel an equipment booking",
    description:
      "Cancel an equipment booking that is still waiting (status reserved), freeing its dates. The caller cancels "
      + "their own; an Equipment Custodian or an Admin may cancel anybody's. A booking the item has already been "
      + "collected against is ended by return_equipment, not here, and a finished booking is history.",
    input: z.object({ booking_id: zId("equipment booking (from list_equipment_bookings or get_equipment)") }).strict(),
    requires: ["equipment.book"], destructive: true,
    uses: ["GET /v1/media/mcp/equipment/bookings/:id", "POST /v1/media/equipment/bookings/:id/cancel"],
    async propose(ctx, a) {
      const { booking: b } = await getBooking(ctx, a.booking_id);
      if (b.status === "cancelled") throw new ToolRefusal("That booking is already cancelled.");
      if (!b.mine && !canManage(ctx)) throw new ToolRefusal("You may only cancel your own booking.");
      /* The route would cancel an active or a completed booking too — leaving an
         item out with no booking behind it, or rewriting one that is over. Only
         a booking still waiting is cancelled from here. */
      if (b.status !== "reserved")
        throw new ToolRefusal(`This booking is ${b.status} and can no longer be changed.`
          + (b.status === "active" ? " The item has been collected against it — return the item instead." : ""));
      return {
        summary: `Cancel ${b.mine ? "your" : `${nameOf(b.booked_by)}'s`} booking of ${label(b.asset)} ${span(b.starts_on, b.ends_on)}.`,
        details: { booking_id: b.id, item: label(b.asset), booked_by: b.booked_by?.name ?? null,
                   starts_on: b.starts_on, ends_on: b.ends_on, project: b.project?.name ?? null },
        warnings: b.mine ? [] : [`Nerve does not tell ${nameOf(b.booked_by)} that their booking was cancelled — let them know.`],
        state: { status: b.status },
      };
    },
    async execute(ctx, a, idem, state) {
      const { booking: b } = await getBooking(ctx, a.booking_id);
      // Already cancelled is what this same confirmation leaves behind: Nerve answers it and changes nothing.
      if (b.status !== "reserved" && b.status !== "cancelled")
        throw new ToolRefusal(`That booking is now ${b.status}, not ${String(state.status)} as it was when you confirmed. `
          + "Nothing was changed.");
      const r = await ctx.call<{ booking?: Record<string, unknown> }>("POST /v1/media/equipment/bookings/:id/cancel",
        { params: { id: a.booking_id }, body: {}, idempotencyKey: idem() });
      return { booking: { id: a.booking_id, status: r.booking?.status ?? "cancelled" } };
    },
  }),

  decideTool({
    name: "checkout_equipment",
    title: "Check equipment out",
    description:
      "Record that an equipment item has been handed over, with the date it is due back (after today; Nerve limits "
      + "how long a loan may run, 30 days at present). By default the caller takes it themselves. An Equipment "
      + "Custodian or an Admin may hand it to somebody else (holder_user_id); nobody else may name another person, "
      + "and an SMC student cannot check out for themselves — a custodian hands it over. Pass booking_id to collect "
      + "against a reservation. Nerve refuses an item that is already out, in maintenance, lost or retired, one "
      + "somebody else has reserved inside the loan, and a borrower who is holding something long overdue. It "
      + "records a real hand-over in the person's name: use it when the item is actually changing hands.",
    input: z.object({
      asset_id: zAssetId,
      expected_return_on: zDate("The day the item is due back"),
      holder_user_id: zUserId("the person taking the item (custodians and Admins only)").optional()
        .describe("Who is taking the item, by id. Leave out when the caller is. Custodians and Admins only."),
      booking_id: zId("booking this checkout collects").optional(),
    }).strict(),
    requires: ["equipment.book"],
    uses: ["GET /v1/media/mcp/equipment/assets/:ref", "GET /v1/media/mcp/equipment/bookings/:id",
           "GET /v1/media/mcp/equipment/borrowers/:id", "POST /v1/media/equipment/:id/checkout"],
    async propose(ctx, a) {
      const me = ctx.me.user, manage = canManage(ctx);
      const holderId = a.holder_user_id ?? me.id, self = holderId === me.id;
      if (!self && !manage) throw new ToolRefusal(ONLY_CUSTODIAN_NAMES_BORROWER);
      if (self && me.platform_team === "smc" && !manage)
        throw new ToolRefusal("Students reserve equipment; a custodian hands it over. "
          + "Create a reservation and collect it from the PID counter.");

      const { asset, custody, upcoming_bookings: upcoming, checkout_today: today } = await getAsset(ctx, a.asset_id);
      const unverified = notInInventory(asset);
      if (unverified) throw new ToolRefusal(unverified);
      if (asset.tracking === "pooled")
        throw new ToolRefusal("This is pooled inventory, which cannot be checked out yet. "
          + "Pooled custody is a separate piece of work; record the issue against a serialized asset.");
      // The upper limit is the route's to state: it owns the number.
      if (a.expected_return_on <= today) throw new ToolRefusal("The expected return date must be in the future.");
      if (UNSERVICEABLE.includes(asset.status as ItemStatus))
        throw new ToolRefusal(`This item is ${asset.status} and cannot be checked out.`);
      if (custody || asset.status === "checked_out")
        throw new ToolRefusal("This item is already checked out."
          + (custody?.holder ? ` (${nameOf(custody.holder)} has it${custody.due_back ? `, due back ${custody.due_back}` : ""}.)` : ""));

      let holder = me.name ?? "you";
      if (!self) {
        /* The route reads an all-digit holder id as a legacy crew number and
           rewrites it, so the person named in the proposal would not be the
           person on the loan. Such an id is not one Nerve issues. */
        if (/^(\d+|\.+)$/.test(holderId))
          throw new ToolRefusal("That is not a Nerve user id. Use search_people or list_equipment_bookings to find the person's id.");
        const b = await ctx.call<{ borrower: Ref; kind: string }>(
          "GET /v1/media/mcp/equipment/borrowers/:id", { params: { id: holderId } });
        if (b.kind === "student" && !asset.lends_to_students)
          throw new ToolRefusal("This inventory does not lend to students. "
            + "Only an inventory marked as lending to students may be issued to one.");
        holder = b.borrower.name ?? holderId;
      }

      /* THE ROUTE TAKES booking_id ON TRUST: it marks that booking active and
         stops treating it as a conflict, without asking whether it is for this
         item, still waiting, or anything to do with the borrower. So all of
         that is established here, and again at the moment of acting. */
      let booking: Booking | null = null;
      if (a.booking_id) {
        booking = (await getBooking(ctx, a.booking_id)).booking;
        if (booking.asset.id !== asset.id)
          throw new ToolRefusal(`Booking ${booking.id} is for ${label(booking.asset)}, not ${label(asset)}.`);
        if (booking.status !== "reserved")
          throw new ToolRefusal(`This booking is ${booking.status} and can no longer be changed.`);
        if (booking.ended) throw new ToolRefusal(`That booking ended on ${booking.ends_on}, so there is nothing left to collect against it.`);
        if (booking.booked_by?.id !== holderId && !manage)
          throw new ToolRefusal(`That booking is ${nameOf(booking.booked_by)}'s. Only an Equipment Custodian or an Admin `
            + "may hand over equipment somebody else reserved.");
      }
      // The loan runs from today to the due date; anyone else's live booking inside it is in the way.
      const clash = upcoming.find((b) => b.id !== a.booking_id && b.booked_by?.id !== holderId
        && b.starts_on <= a.expected_return_on && b.ends_on >= today);
      if (clash)
        throw new ToolRefusal(`This item is reserved by somebody else from ${clash.starts_on} to ${clash.ends_on}. `
          + "Choose an earlier return date, or ask the holder of that reservation.");
      const unlinked = booking ? undefined : upcoming.find((b) => b.status === "reserved" && b.booked_by?.id === holderId
        && b.starts_on <= a.expected_return_on && b.ends_on >= today);

      return {
        summary: `Check out ${label(asset)} to ${self ? `${holder} (the caller)` : holder}, due back ${a.expected_return_on}.`
          + (booking ? ` This collects ${booking.booked_by?.id === holderId ? "their" : `${nameOf(booking.booked_by)}'s`} `
            + `booking ${span(booking.starts_on, booking.ends_on)}.` : ""),
        details: { item: label(asset), condition: asset.condition, to: holder, due_back: a.expected_return_on,
                   handed_over_by: me.name ?? null,
                   booking: booking ? { id: booking.id, booked_by: booking.booked_by?.name ?? null,
                                        starts_on: booking.starts_on, ends_on: booking.ends_on } : null },
        warnings: [
          `${self ? "The caller is" : `${holder} is`} recorded as holding the item, in its present condition (${asset.condition}), until it is checked in.`,
          ...(booking && booking.starts_on > today
            ? [`That booking does not start until ${booking.starts_on}; collecting against it now makes it active from today.`] : []),
          ...(unlinked ? [`${self ? "The caller has" : `${holder} has`} booking ${unlinked.id} on this item `
            + `${span(unlinked.starts_on, unlinked.ends_on)}. Pass booking_id ${unlinked.id} to collect against it; `
            + "otherwise that booking stays open."] : []),
        ],
        state: { booking: booking?.status ?? null },
      };
    },
    async execute(ctx, a, idem, state) {
      if (a.booking_id) {
        const { booking: b } = await getBooking(ctx, a.booking_id);
        const holderId = a.holder_user_id ?? ctx.me.user.id;
        /* 'active' is what this same confirmation leaves behind — and an active
           booking means the item is out, so Nerve either replays the checkout
           it already made or refuses a second one. Nothing else may pass. */
        if (b.asset.id !== a.asset_id || !["reserved", "active"].includes(b.status)
            || (b.booked_by?.id !== holderId && !canManage(ctx)))
          throw new ToolRefusal(`That booking is now ${b.status}, not ${String(state.booking)} as it was when you confirmed, `
            + "or is no longer yours to collect. Nothing was changed — propose the checkout again.");
      }
      const r = await ctx.call<{ transaction: Record<string, unknown> }>("POST /v1/media/equipment/:id/checkout", {
        params: { id: a.asset_id }, idempotencyKey: idem(),
        body: { expected_return_at: a.expected_return_on,
                ...(a.holder_user_id ? { holder_id: a.holder_user_id } : {}),
                ...(a.booking_id ? { booking_id: a.booking_id } : {}) },
      });
      return { loan_id: Number(r.transaction.id), asset_id: a.asset_id, holder_id: r.transaction.holder_id,
               due_back: r.transaction.expected_return_at, condition_at_checkout: r.transaction.condition_noted,
               booking_id: a.booking_id ?? null };
    },
  }),

  decideTool({
    name: "return_equipment",
    title: "Check equipment back in",
    description:
      "Record that an equipment item has come back. The person holding it may return it themselves; an Equipment "
      + "Custodian or an Admin may take it back from anybody. Give the condition it came back in when that is "
      + "known: if it is worse than when it went out, Nerve opens a damage report and puts the item into "
      + "maintenance instead of back on the shelf, and the result says so. The booking it was collected against is "
      + "completed. Use it when the item has actually been returned.",
    input: z.object({
      asset_id: zAssetId,
      condition: CONDITION.optional().describe("The condition it came back in. Leave out only if it is unchanged."),
    }).strict(),
    requires: ["equipment.book"],
    uses: ["GET /v1/media/mcp/equipment/assets/:ref", "POST /v1/media/equipment/:id/checkin"],
    async propose(ctx, a) {
      const { asset, custody, maintenance } = await getAsset(ctx, a.asset_id);
      if (!custody) throw new ToolRefusal("This item is not checked out, so it cannot be checked in.");
      const mine = custody.holder?.id === ctx.me.user.id;
      if (!mine && !canManage(ctx)) throw new ToolRefusal("Only the holder, a Custodian or an Admin may check this item in.");
      const went = custody.condition_at_checkout;
      const worse = !!a.condition && isCondition(went) && isConditionDrop(went, a.condition);
      return {
        summary: `Check in ${label(asset)}, ${mine ? "which the caller holds" : `returned by ${nameOf(custody.holder)}`}`
          + (a.condition ? `, in ${a.condition} condition` : "") + ".",
        details: { item: label(asset), returned_by: custody.holder?.name ?? null, due_back: custody.due_back,
                   condition_at_checkout: went, condition_on_return: a.condition ?? "unchanged" },
        warnings: [
          ...(worse ? [`It went out in ${went} condition. Returning it as ${a.condition} opens a damage report and puts `
            + "it into maintenance until a custodian resolves that and it passes inspection."] : []),
          ...(!worse && maintenance.open_count > 0
            ? [`It has ${plural(maintenance.open_count, "open maintenance record")}, so it goes to maintenance, not back on the shelf.`] : []),
          ...(custody.overdue_days > 0 ? [`It is ${plural(custody.overdue_days, "day")} overdue.`] : []),
        ],
        state: { loan: custody.loan_id },
      };
    },
    async execute(ctx, a, idem, state) {
      const { custody } = await getAsset(ctx, a.asset_id);
      /* Not out any more is what this same confirmation leaves behind: Nerve
         replays the check-in it made, or says the item is not out. A DIFFERENT
         loan is somebody else's custody, and is not this confirmation's to end. */
      if (custody && custody.loan_id !== state.loan)
        throw new ToolRefusal("This item was returned and checked out again since you confirmed. "
          + "Nothing was changed — propose the return again.");
      const r = await ctx.call<{ transaction: Record<string, unknown>; damaged?: boolean }>(
        "POST /v1/media/equipment/:id/checkin", { params: { id: a.asset_id }, idempotencyKey: idem(),
          body: a.condition ? { condition_noted: a.condition } : {} });
      return { asset_id: a.asset_id, returned_by_id: r.transaction.holder_id, condition: r.transaction.condition_noted,
               damage_report_opened: !!r.damaged,
               now: r.damaged ? "in maintenance until the damage report is resolved" : "checked in" };
    },
  }),

  decideTool({
    name: "report_equipment_damage",
    title: "Report damaged equipment",
    description:
      "Open a damage report on an equipment item. For an Equipment Custodian or an Admin. It takes the item out of "
      + "service — its status becomes maintenance, unless somebody is holding it, in which case it stays checked "
      + "out to them — until a custodian resolves the report in Nerve and the item passes inspection. The "
      + "custodians of its inventory are notified. Resolving a report, recording repair costs and inspections are "
      + "done in Nerve, not here.",
    input: z.object({
      asset_id: zAssetId,
      description: z.string().trim().min(5).max(1000).describe("What is wrong with it, in the person's own words."),
    }).strict(),
    requires: ["equipment.manage"],
    uses: ["GET /v1/media/mcp/equipment/assets/:ref", "POST /v1/media/equipment/:id/damage"],
    async propose(ctx, a) {
      if (!canManage(ctx)) throw new ToolRefusal("Only an Equipment Custodian or an Admin may report damage.");
      const { asset, custody, maintenance, upcoming_bookings: upcoming } = await getAsset(ctx, a.asset_id);
      if (asset.status === "retired") throw new ToolRefusal("A retired asset has no maintenance workflow.");
      return {
        summary: `Report damage to ${label(asset)}: “${a.description}” `
          + (custody ? `It stays checked out to ${nameOf(custody.holder)} and cannot be lent again`
                     : "It is taken out of service (maintenance)")
          + " until the report is resolved and the item passes inspection.",
        details: { item: label(asset), status_now: asset.status, held_by: custody?.holder?.name ?? null,
                   description: a.description, reported_by: ctx.me.user.name ?? null },
        warnings: [
          "The custodians of its inventory are notified.",
          ...(maintenance.open_count > 0
            ? [`It already has ${plural(maintenance.open_count, "open maintenance record")}; this adds another.`] : []),
          ...(upcoming.length ? [`It has ${plural(upcoming.length, "booking")} still to come. They are not cancelled by this.`] : []),
        ],
      };
    },
    async execute(ctx, a, idem) {
      // The route also opens 'maintenance' and 'repair' records; this tool reports damage and nothing else.
      const r = await ctx.call<{ record: Record<string, unknown> }>("POST /v1/media/equipment/:id/damage", {
        params: { id: a.asset_id }, idempotencyKey: idem(), body: { kind: "damage_report", description: a.description } });
      return { record_id: Number(r.record.id), asset_id: a.asset_id, kind: r.record.kind, started_on: r.record.started_at };
    },
  }),
];
