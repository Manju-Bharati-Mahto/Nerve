/* ═══════════════════════════════════════════════════════════════════════════
   NERVE MEDIA OPS — MCP: SCOPED READS FOR EQUIPMENT  (/api/v1/media/mcp/equipment/*)

   Same contract as mediaops-mcp-api.ts: visibility decided by the predicates in
   the kit (never re-derived here), the smallest true answer, no contact
   details, and text a person typed wrapped as { untrusted_text: true, text }.

   WHY THE BROWSER'S OWN READS ARE NOT SIMPLY ALLOW-LISTED. GET /equipment and
   GET /equipment/:id are built for the Asset 360 page: every identifier an
   asset carries (its QR token among them), serial numbers, purchase cost,
   insurance policy numbers, and whole ledger rows by to_jsonb(). GET
   /equipment/bookings is the department's schedule — everybody's bookings,
   each with its project's name whether or not the reader can open that
   project. GET /equipment/dashboard is a page, not an answer. A model needs
   none of that to say whether the FX3 is free on Friday.

   What a connected application gets instead:

     · an asset by what a person calls it — its name, tag or internal code —
       with who holds it BY NAME, what is booked next and what repair is open;
     · bookings: the caller's own, or everyone's for a custodian or an Admin;
     · the project a booking is for, only when the caller can open that project;
     · for an asset outside the caller's inventories, 404 — exactly what an
       invented id gets. Never 403: a refusal must not confirm it exists.

   GET /equipment/availability is NOT repeated here. It is already scoped,
   paged and free of contact details, and its verdict is the booking
   constraint's own; a second copy of that rule could only drift from it. The
   allow-list admits it as it stands and the tool shapes what it returns.
   ═══════════════════════════════════════════════════════════════════════════ */
import type express from "express";
import { pool } from "./db.js";
import { untrusted, type McpKit, type McpUser } from "./mediaops-mcp-api.js";

type Row = Record<string, unknown>;

const person = (id: unknown, name: unknown) => (id ? { id: String(id), name: name ? String(name) : null } : null);
const num = (v: unknown) => (v == null ? null : Number(v));
const clampLimit = (v: unknown, def = 25, max = 50) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 1 ? Math.min(Math.floor(n), max) : def;
};
/** A positive id that fits a BIGINT, or 0 — so a silly number is "not found", not a 500. */
const posInt = (v: unknown) => {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
};
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const D = (col: string) => `to_char(${col}, 'YYYY-MM-DD')`;
const like = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;
/** What a person calls it: "Sony FX3". The tag stands in when nobody recorded a make or model. */
const assetName = (r: Row) =>
  [r.make, r.model].map((v) => String(v ?? "").trim()).filter(Boolean).join(" ") || String(r.asset_tag);

const ASSET_STATUSES = ["available", "checked_out", "maintenance", "lost", "retired"];
const BOOKING_STATUSES = ["reserved", "active", "completed", "cancelled"];
const NOT_FOUND = "Asset not found.";

export function registerEquipmentMcpApi(app: express.Express, k: McpKit): void {
  const { P, asyncHandler, sendError, getSingleParam } = k;

  // ── Which inventories a LIST may draw from ────────────────────────────────
  /* The kit hands over the caller's scope as an opaque value and ONE question
     that can be asked of it: assetScopeOk(scope, assetId). That is exactly
     right for a single asset and unusable for a list — a page of fifty would
     be fifty questions, and an honest total one question per asset in the
     estate.

     An asset's reach is decided by the inventory it belongs to (that is what
     an inventory scope IS), so the question is asked once per inventory, about
     one asset in it, and the answers are bound into the list's WHERE. Nothing
     here opens the scope or restates the rule; it only asks, and it asks again
     on every request, so a grant removed a moment ago is already in force.

     It fails closed: an inventory nobody could be asked about is left out. */
  interface Reach { unscoped: boolean; scopeIds: number[] }

  async function reachOf(u: McpUser): Promise<Reach> {
    const scope = await k.inventoryScopeOf(u);
    const inventories = (await pool.query(`SELECT DISTINCT scope_id FROM mo_equipment_items`)).rows;
    const one = async (scopeId: number | null) => (await pool.query(
      scopeId == null ? `SELECT id FROM mo_equipment_items WHERE scope_id IS NULL ORDER BY id LIMIT 1`
                      : `SELECT id FROM mo_equipment_items WHERE scope_id = $1 ORDER BY id LIMIT 1`,
      scopeId == null ? [] : [scopeId])).rows[0]?.id as unknown;
    const out: Reach = { unscoped: false, scopeIds: [] };
    for (const inv of inventories) {
      const scopeId = inv.scope_id == null ? null : Number(inv.scope_id);
      let reached = false;
      /* "No" and "that asset was removed a moment ago" are the same answer from
         assetScopeOk, so a no is believed only about an asset still there. */
      for (let attempt = 0; attempt < 3 && !reached; attempt++) {
        const id = await one(scopeId);
        if (id == null) break;
        reached = await k.assetScopeOk(scope, Number(id));
        if (!reached && (await pool.query(`SELECT 1 FROM mo_equipment_items WHERE id = $1`, [id])).rows[0]) break;
      }
      if (!reached) continue;
      if (scopeId == null) out.unscoped = true; else out.scopeIds.push(scopeId);
    }
    return out;
  }
  /** Bind that reach and get its clause back. `i` is mo_equipment_items. */
  const reachSql = (reach: Reach, params: unknown[]) => {
    params.push(reach.unscoped, reach.scopeIds);
    return `((i.scope_id IS NULL AND $${params.length - 1}::boolean) OR i.scope_id = ANY($${params.length}::bigint[]))`;
  };

  /* One asset, by id, asset tag or internal code — or null. Not there and not
     yours answer alike, and here the kit's own check is made asset by asset.
     A tag is matched whatever its case: it is read off a label and typed. */
  async function findAsset(u: McpUser, raw: string): Promise<number | null> {
    const ref = raw.trim();
    if (!ref || ref.length > 60) return null;
    const byId = /^\d{1,15}$/.test(ref);
    const hits = (await pool.query(
      byId ? `SELECT id FROM mo_equipment_items WHERE id = $1 AND deleted_at IS NULL`
           : `SELECT id FROM mo_equipment_items
               WHERE (upper(asset_tag) = upper($1) OR upper(internal_code) = upper($1)) AND deleted_at IS NULL
               ORDER BY id LIMIT 5`, [byId ? Number(ref) : ref])).rows;
    if (!hits.length) return null;
    const scope = await k.inventoryScopeOf(u);
    for (const h of hits) if (await k.assetScopeOk(scope, Number(h.id))) return Number(h.id);
    return null;
  }

  // ── Shapes ────────────────────────────────────────────────────────────────
  /* WHO HAS IT is the ledger's answer, by the rule every custody read in Nerve
     uses: the latest transaction by (occurred_at DESC, id DESC), and it is
     custody only if that row is a check-out. The status column is reported
     beside it, never instead of it. */
  const CUSTODY = `
      LEFT JOIN LATERAL (
        SELECT t.id, t.action, t.holder_id, t.occurred_at, t.expected_return_at, t.condition_noted, t.booking_id
          FROM mo_equipment_transactions t WHERE t.equipment_item_id = i.id
         ORDER BY t.occurred_at DESC, t.id DESC LIMIT 1) lx ON TRUE
      LEFT JOIN users hu ON hu.id = lx.holder_id`;
  const ASSETS = `FROM mo_equipment_items i
      LEFT JOIN mo_equipment_categories c ON c.id = i.category_id
      LEFT JOIN mo_inventory_scopes inv ON inv.id = i.scope_id${CUSTODY}`;
  /* $1 is today in Nerve's timezone. The inventory's NAME travels; its id — the
     authorization key — does not, as in every other equipment read model. */
  const ASSET_COLUMNS = `i.id, i.asset_tag, i.internal_code, i.make, i.model, i.condition, i.status, i.pool_quantity,
      i.verification_state, COALESCE(i.tracking_mode, c.tracking_mode, 'individual') AS tracking_mode,
      c.name AS category_name, inv.name AS inventory_name,
      (lx.action = 'check_out') AS held, lx.holder_id, hu.full_name AS holder_name,
      ${D("lx.expected_return_at")} AS due_at,
      GREATEST(0, COALESCE($1::date - lx.expected_return_at, 0))::int AS overdue_days,
      (SELECT count(*) FROM mo_maintenance_records m
        WHERE m.equipment_item_id = i.id AND m.resolved_at IS NULL)::int AS open_maintenance`;

  const shapeAsset = (r: Row) => {
    const held = r.held === true;
    return {
      id: Number(r.id), tag: String(r.asset_tag), code: r.internal_code ?? null, name: assetName(r),
      category: r.category_name ?? null, inventory: r.inventory_name ?? null,
      condition: r.condition, status: r.status, tracking: r.tracking_mode,
      ...(r.tracking_mode === "pooled" ? { pool_quantity: num(r.pool_quantity) } : {}),
      held_by: held ? person(r.holder_id, r.holder_name) : null,
      due_back: held ? r.due_at ?? null : null,
      overdue_days: held ? Number(r.overdue_days ?? 0) : 0,
      open_maintenance: Number(r.open_maintenance ?? 0),
    };
  };

  /* $1 is today. A booking whose last day has passed is over whatever its
     status still says (nothing sweeps the table), so `ended` says so. */
  const BOOKINGS = `FROM mo_equipment_bookings b
      JOIN mo_equipment_items i ON i.id = b.equipment_item_id
      LEFT JOIN users us ON us.id = b.user_id
      LEFT JOIN mo_projects pr ON pr.id = b.project_id AND pr.deleted_at IS NULL`;
  const BOOKING_COLUMNS = `b.id, b.status, ${D("b.starts_at")} AS starts_on, ${D("b.ends_at")} AS ends_on,
      (b.ends_at < $1::date) AS ended, b.user_id, us.full_name AS user_name,
      pr.id AS project_id, pr.code AS project_code, pr.name AS project_name,
      i.id AS asset_id, i.asset_tag, i.internal_code, i.make, i.model`;

  /* A booking names its project only to someone who can open that project.
     POST /equipment/bookings stores whatever project id it is sent, so without
     this a booking would be a way to read the name of any project by number. */
  async function openable(u: McpUser, rows: Row[]): Promise<Set<number>> {
    const out = new Set<number>();
    for (const id of new Set(rows.filter((r) => r.project_id != null).map((r) => Number(r.project_id))))
      if (await k.seesProject(u, id)) out.add(id);
    return out;
  }
  const shapeBooking = (r: Row, u: McpUser, manage: boolean, projects: Set<number>) => {
    const mine = String(r.user_id ?? "") === u.id;
    return {
      id: Number(r.id), status: r.status, starts_on: r.starts_on, ends_on: r.ends_on, ended: r.ended === true,
      asset: { id: Number(r.asset_id), tag: String(r.asset_tag), code: r.internal_code ?? null, name: assetName(r) },
      booked_by: person(r.user_id, r.user_name), mine,
      project: r.project_id != null && projects.has(Number(r.project_id))
        ? { id: Number(r.project_id), code: r.project_code, name: r.project_name } : null,
      /* Advisory — the route decides. Only a reservation still waiting is
         offered: an active one is in somebody's hands, a finished one is history. */
      can_cancel: r.status === "reserved" && (mine || manage),
    };
  };

  // ── Search ────────────────────────────────────────────────────────────────
  app.get(`${P}/mcp/equipment/assets`, asyncHandler(async (req, res) => {
    const u = await k.requireEquipment(res); if (!u) return;
    const q = req.query as Record<string, string | undefined>;
    /* $1 is today and $2 the caller, in every branch. Postgres refuses a
       parameter nothing refers to, and the count below needs neither unless a
       filter asks, so the first conditions name them harmlessly. */
    const params: unknown[] = [k.nerveToday(), u.id];
    /* A record nobody has verified is not inventory yet: drafts stay off the
       catalogue here exactly as they do in the browser's. */
    const where = ["i.deleted_at IS NULL", "$1::date IS NOT NULL", "$2::text IS NOT NULL", "i.verification_state = 'active'"];
    where.push(reachSql(await reachOf(u), params));
    const add = (sql: (n: string) => string, v: unknown) => { params.push(v); where.push(sql(`$${params.length}`)); };
    const text = (q.q ?? "").trim().slice(0, 120);
    if (text) add((n) => `(i.asset_tag ILIKE ${n} OR i.internal_code ILIKE ${n} OR c.name ILIKE ${n}
                           OR concat_ws(' ', i.make, i.model) ILIKE ${n})`, like(text));
    const category = (q.category ?? "").trim().slice(0, 80);
    if (category) add((n) => `c.name ILIKE ${n}`, like(category));
    if (q.status) {
      if (!ASSET_STATUSES.includes(q.status)) return sendError(res, 400, "Unknown equipment status.");
      add((n) => `i.status = ${n}`, q.status);
    } else {
      // Retired assets are history, not stock: asked for by name.
      where.push(`i.status <> 'retired'`);
    }
    if (q.held_by_me === "true") where.push(`lx.action = 'check_out' AND lx.holder_id = $2`);
    if (q.overdue_only === "true") where.push(`lx.action = 'check_out' AND lx.expected_return_at < $1::date`);
    const limit = clampLimit(q.limit);
    const W = where.join(" AND ");
    const total = Number((await pool.query(`SELECT count(*)::int AS c ${ASSETS} WHERE ${W}`, params)).rows[0].c);
    const rows = (await pool.query(
      `SELECT ${ASSET_COLUMNS}, nb.id AS nb_id, ${D("nb.starts_at")} AS nb_starts_on, ${D("nb.ends_at")} AS nb_ends_on,
              nb.user_id AS nb_user_id, nu.full_name AS nb_user_name
         ${ASSETS}
         LEFT JOIN LATERAL (
           SELECT b.id, b.starts_at, b.ends_at, b.user_id FROM mo_equipment_bookings b
            WHERE b.equipment_item_id = i.id AND b.status IN ('reserved','active') AND b.ends_at >= $1::date
            ORDER BY b.starts_at, b.id LIMIT 1) nb ON TRUE
         LEFT JOIN users nu ON nu.id = nb.user_id
        WHERE ${W} ORDER BY i.asset_tag, i.id LIMIT ${limit}`, params)).rows;
    res.json({
      total, truncated: total > rows.length,
      assets: rows.map((r) => ({
        ...shapeAsset(r),
        next_booking: r.nb_id == null ? null : { id: Number(r.nb_id), starts_on: r.nb_starts_on, ends_on: r.nb_ends_on,
                                                 booked_by: person(r.nb_user_id, r.nb_user_name) },
      })),
    });
  }));

  // ── One asset ─────────────────────────────────────────────────────────────
  app.get(`${P}/mcp/equipment/assets/:ref`, asyncHandler(async (req, res) => {
    const u = await k.requireEquipment(res); if (!u) return;
    const id = await findAsset(u, getSingleParam(req.params.ref));
    if (!id) return sendError(res, 404, NOT_FOUND);
    const today = k.nerveToday();
    const [asset, bookings, repairs, manage] = await Promise.all([
      pool.query(
        `SELECT ${ASSET_COLUMNS}, i.notes, inv.lends_to_students, lx.id AS loan_id, lx.occurred_at AS checked_out_at,
                lx.condition_noted, lx.booking_id AS loan_booking_id,
                /* The day CHECKOUT judges a due date by. That handler compares
                   against the database's own CURRENT_DATE, so this is read the
                   same way rather than assumed equal to Nerve's today. */
                ${D("CURRENT_DATE")} AS checkout_today
           ${ASSETS} WHERE i.id = $2 AND i.deleted_at IS NULL`, [today, id]),
      // Live and not over: what a new booking or a checkout has to fit around.
      pool.query(
        `SELECT ${BOOKING_COLUMNS} ${BOOKINGS}
          WHERE b.equipment_item_id = $2 AND b.status IN ('reserved','active') AND b.ends_at >= $1::date
          ORDER BY b.starts_at, b.id LIMIT 21`, [today, id]),
      pool.query(
        `SELECT m.id, m.kind, m.description, ${D("m.started_at")} AS started_on, m.reported_by, ru.full_name AS reported_by_name
           FROM mo_maintenance_records m LEFT JOIN users ru ON ru.id = m.reported_by
          WHERE m.equipment_item_id = $1 AND m.resolved_at IS NULL
          ORDER BY m.started_at DESC NULLS LAST, m.id DESC LIMIT 10`, [id]),
      k.canManageEquipment(u),
    ]);
    const r = asset.rows[0] as Row | undefined;
    if (!r) return sendError(res, 404, NOT_FOUND);
    const held = r.held === true;
    const upcoming = bookings.rows.slice(0, 20) as Row[];
    const projects = await openable(u, upcoming);
    res.json({
      asset: {
        ...shapeAsset(r),
        // Whether this inventory's equipment may be issued to an SMC student.
        lends_to_students: r.lends_to_students === true,
        // 'active' is inventory; anything else is a record nobody has accepted yet.
        verification_state: r.verification_state,
        notes: untrusted(r.notes, 500),
      },
      custody: held ? {
        holder: person(r.holder_id, r.holder_name), checked_out_at: r.checked_out_at, due_back: r.due_at ?? null,
        overdue_days: Number(r.overdue_days ?? 0), condition_at_checkout: r.condition_noted ?? null,
        loan_id: Number(r.loan_id), booking_id: num(r.loan_booking_id),
      } : null,
      upcoming_bookings: upcoming.map((b) => {
        const { asset: _same, ...rest } = shapeBooking(b, u, manage, projects);
        void _same;
        return rest;
      }),
      upcoming_bookings_truncated: bookings.rows.length > upcoming.length,
      maintenance: {
        open_count: Number(r.open_maintenance ?? 0),
        open: repairs.rows.map((m) => ({ id: Number(m.id), kind: m.kind, started_on: m.started_on,
          description: untrusted(m.description, 600), reported_by: person(m.reported_by, m.reported_by_name) })),
      },
      // Advisory — each route decides for itself.
      you_can: { manage_equipment: manage, return_it: held && (String(r.holder_id ?? "") === u.id || manage) },
      checkout_today: r.checkout_today,
    });
  }));

  // ── Bookings ──────────────────────────────────────────────────────────────
  /* The caller's own, unless they run the cupboard. Who has a given asset on a
     given day is on the asset (above) and in availability, for anyone who can
     see the asset; "everything Asha has reserved" is a custodian's question. */
  app.get(`${P}/mcp/equipment/bookings`, asyncHandler(async (req, res) => {
    const u = await k.requireEquipment(res); if (!u) return;
    const q = req.query as Record<string, string | undefined>;
    const manage = await k.canManageEquipment(u);
    const who = (q.who ?? "me").trim();
    const whose = who === "me" || who === u.id ? u.id : who === "everyone" ? null : who;
    if (whose !== u.id && !manage)
      return sendError(res, 403, "Only an Equipment Custodian or an Admin may list other people's bookings.");
    const params: unknown[] = [k.nerveToday()];
    const where = ["i.deleted_at IS NULL", "$1::date IS NOT NULL", reachSql(await reachOf(u), params)];
    const add = (sql: (n: string) => string, v: unknown) => { params.push(v); where.push(sql(`$${params.length}`)); };
    if (whose) add((n) => `b.user_id = ${n}`, whose);
    if (q.asset_id) add((n) => `b.equipment_item_id = ${n}`, posInt(q.asset_id));
    const history = !!q.status || q.include_past === "true";
    if (q.status) {
      const wanted = q.status.split(",").map((s) => s.trim()).filter((s) => BOOKING_STATUSES.includes(s));
      if (!wanted.length) return sendError(res, 400, "Unknown booking status.");
      add((n) => `b.status = ANY(${n}::text[])`, wanted);
    } else if (!history) {
      // An unfiltered list means what is still to come: live, and not over.
      where.push(`b.status IN ('reserved','active') AND b.ends_at >= $1::date`);
    }
    for (const key of ["from", "to"] as const)
      if (q[key] && !isDay(q[key])) return sendError(res, 400, `${key} must be a date, as YYYY-MM-DD.`);
    // Overlap, not containment: a booking is "in" a window for every day it covers.
    if (q.from) add((n) => `b.ends_at >= ${n}::date`, q.from);
    if (q.to) add((n) => `b.starts_at <= ${n}::date`, q.to);
    const limit = clampLimit(q.limit);
    const W = where.join(" AND ");
    const total = Number((await pool.query(`SELECT count(*)::int AS c ${BOOKINGS} WHERE ${W}`, params)).rows[0].c);
    const rows = (await pool.query(
      `SELECT ${BOOKING_COLUMNS} ${BOOKINGS} WHERE ${W}
        ORDER BY b.starts_at ${history ? "DESC" : "ASC"}, b.id LIMIT ${limit}`, params)).rows as Row[];
    const projects = await openable(u, rows);
    res.json({
      whose: whose === u.id ? "mine" : whose ? "one_person" : "everyone", total, truncated: total > rows.length,
      bookings: rows.map((r) => shapeBooking(r, u, manage, projects)),
    });
  }));

  app.get(`${P}/mcp/equipment/bookings/:id`, asyncHandler(async (req, res) => {
    const u = await k.requireEquipment(res); if (!u) return;
    const id = posInt(getSingleParam(req.params.id));
    const r = id ? (await pool.query(
      `SELECT ${BOOKING_COLUMNS} ${BOOKINGS} WHERE b.id = $2 AND i.deleted_at IS NULL`,
      [k.nerveToday(), id])).rows[0] as Row | undefined : undefined;
    /* A booking id is a handle on an asset, so it is scoped by the asset it is
       for — or it would be a way round the asset check. The same 404 either way. */
    if (!r || !(await k.assetScopeOk(await k.inventoryScopeOf(u), Number(r.asset_id))))
      return sendError(res, 404, "Booking not found.");
    res.json({ booking: shapeBooking(r, u, await k.canManageEquipment(u), await openable(u, [r])) });
  }));

  // ── Who a custodian is about to hand equipment to ─────────────────────────
  /* A name for an id, so a proposal can say "to Asha" rather than "to mo-u41".
     Only for the people who may name a borrower at all — the checkout route
     refuses anybody else in these same words — and only for someone equipment
     can be lent to: Media Crew, or an SMC student. Whether THIS asset may go to
     THAT person is still the checkout route's to decide. */
  app.get(`${P}/mcp/equipment/borrowers/:id`, asyncHandler(async (req, res) => {
    const u = await k.requireEquipment(res); if (!u) return;
    if (!(await k.canManageEquipment(u)))
      return sendError(res, 403, "Only an Equipment Custodian or an Admin may check equipment out to somebody else.");
    const t = (await pool.query(
      `SELECT id, full_name, team, status FROM users WHERE id = $1`, [getSingleParam(req.params.id)])).rows[0];
    if (!t || (t.team !== "media" && t.team !== "smc"))
      return sendError(res, 404, "That borrower is not an active member of the media crew.");
    if (t.status && t.status !== "active") return sendError(res, 404, "That borrower's account is not active.");
    res.json({ borrower: person(t.id, t.full_name), kind: t.team === "smc" ? "student" : "crew" });
  }));

  // ── Where the cupboard stands ─────────────────────────────────────────────
  /* Counts only, over the inventories the caller can reach. Each figure means
     what the same word means on Nerve's own inventory dashboard:

       available    on the shelf, its record accepted, no repair open
       reserved     a live booking that has not ended
       maintenance  a repair is open (not merely the status column)
       overdue      checked out, and due back before today */
  app.get(`${P}/mcp/equipment/dashboard`, asyncHandler(async (_req, res) => {
    const u = await k.requireEquipment(res); if (!u) return;
    const today = k.nerveToday();
    const params: unknown[] = [today, u.id];
    const W = `i.deleted_at IS NULL AND $1::date IS NOT NULL AND $2::text IS NOT NULL AND ${reachSql(await reachOf(u), params)}`;
    const OPEN_REPAIR = `EXISTS (SELECT 1 FROM mo_maintenance_records m
                                  WHERE m.equipment_item_id = i.id AND m.resolved_at IS NULL)`;
    const AVAILABLE = `i.status = 'available' AND i.verification_state = 'active' AND NOT ${OPEN_REPAIR}`;
    const [summary, categories, mine] = await Promise.all([
      pool.query(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE ${AVAILABLE})::int AS available,
                count(*) FILTER (WHERE i.status = 'checked_out')::int AS checked_out,
                count(*) FILTER (WHERE EXISTS (SELECT 1 FROM mo_equipment_bookings b
                                                WHERE b.equipment_item_id = i.id AND b.status IN ('reserved','active')
                                                  AND b.ends_at >= $1::date))::int AS reserved,
                count(*) FILTER (WHERE ${OPEN_REPAIR})::int AS maintenance,
                count(*) FILTER (WHERE i.status = 'checked_out' AND lx.expected_return_at < $1::date)::int AS overdue,
                count(*) FILTER (WHERE i.verification_state IN ('draft','pending_verification'))::int AS pending_verification,
                count(*) FILTER (WHERE i.status = 'lost')::int AS lost,
                count(*) FILTER (WHERE i.status = 'retired')::int AS retired,
                count(*) FILTER (WHERE lx.action = 'check_out' AND lx.holder_id = $2)::int AS my_held,
                count(*) FILTER (WHERE lx.action = 'check_out' AND lx.holder_id = $2
                                   AND lx.expected_return_at < $1::date)::int AS my_overdue
           FROM mo_equipment_items i${CUSTODY} WHERE ${W}`, params),
      pool.query(
        `SELECT COALESCE(c.name, 'Uncategorised') AS category, count(*)::int AS total,
                count(*) FILTER (WHERE ${AVAILABLE})::int AS available
           FROM mo_equipment_items i LEFT JOIN mo_equipment_categories c ON c.id = i.category_id
          WHERE ${W} GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 51`, params),
      pool.query(
        `SELECT count(*)::int AS c FROM mo_equipment_bookings b JOIN mo_equipment_items i ON i.id = b.equipment_item_id
          WHERE ${W} AND b.user_id = $2 AND b.status IN ('reserved','active') AND b.ends_at >= $1::date`, params),
    ]);
    const s = summary.rows[0] as Row;
    res.json({
      as_of: today,
      assets: { total: s.total, available: s.available, checked_out: s.checked_out, reserved: s.reserved,
                maintenance: s.maintenance, overdue: s.overdue, pending_verification: s.pending_verification,
                lost: s.lost, retired: s.retired },
      by_category: categories.rows.slice(0, 50).map((c) => ({ category: c.category, total: c.total, available: c.available })),
      by_category_truncated: categories.rows.length > 50,
      mine: { holding: s.my_held, overdue: s.my_overdue, upcoming_bookings: Number(mine.rows[0].c) },
    });
  }));
}
