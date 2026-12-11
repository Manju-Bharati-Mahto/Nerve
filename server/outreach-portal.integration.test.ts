// @vitest-environment node
/* INTEGRATION — Outreach and Meme Pages keep separate data, against a real
   PostgreSQL: lists, campaigns, posts, and what moving between them does.

   Fixtures are "mp…" rows, removed afterwards. Skips cleanly when no test
   database is reachable. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolveTestDatabaseUrl } from "./test-db.js";

let dbUp = false;
let db: typeof import("./outreach-db.js");
let pool: import("pg").Pool;
try {
  const url = resolveTestDatabaseUrl();
  process.env.DATABASE_URL = url;
  const pg = await import("pg");
  pool = new pg.default.Pool({ connectionString: url });
  await pool.query("SELECT 1");
  db = await import("./outreach-db.js");
  dbUp = true;
} catch { /* no database here; the suite skips */ }
const maybe = () => (dbUp ? it : it.skip);

const RUN = `mp${Date.now().toString(36)}`;
const page = (tag: string, portal: "outreach" | "meme", state = "Gujarat") => db.createPage({
  handle: `${RUN}_${tag}`, portal, geography: "Somewhere", state, type: "state", follower_tier: "1", inventory_posts: 10, inventory_stories: 5,
});
const campaign = (tag: string, portal: "outreach" | "meme", pages: string[], state = "") => db.createCampaign({
  name: `${RUN} ${tag}`, portal, start_date: "2026-12-01", state, status: "planning", budget_posts: 1, budget_stories: 0, budget_reels: 0,
  approvers: [], creative_variants: [], assigned_page_ids: pages,
});
const livePost = (tag: string, pageId: string, campaignId: string | null = null) => db.upsertPostByInstagramId({
  instagram_id: `${RUN}-${tag}`, page_id: pageId, campaign_id: campaignId, date: "2026-12-05", type: "reel", caption: "", status: "published",
  likes: 1, comments: 1, views: 100, permalink: `https://www.instagram.com/p/${RUN}${tag}/`, added_as_live: true,
});
const mine = <T extends { id: string }>(rows: T[], ids: string[]) => rows.filter(r => ids.includes(r.id)).map(r => r.id).sort();

beforeAll(async () => {
  if (!dbUp) return;
  for (let attempt = 0; ; attempt++) {   // other suites bootstrap in parallel
    try { await db.bootstrapOutreach(); break; } catch (err) {
      if (attempt >= 4) throw err;
      await new Promise(r => setTimeout(r, 200));
    }
  }
});
afterAll(async () => {
  if (!dbUp) return;
  await pool.query(`DELETE FROM outreach_campaigns WHERE name LIKE $1`, [`${RUN}%`]);
  await pool.query(`DELETE FROM outreach_pages WHERE handle LIKE $1`, [`${RUN}%`]);
  // The delete triggers archived them; these are fixtures, not history.
  await pool.query(`DELETE FROM outreach_posts_archive WHERE instagram_id LIKE $1`, [`${RUN}%`]);
  await pool.query(`DELETE FROM outreach_pages_archive WHERE handle LIKE $1`, [`${RUN}%`]);
  await pool.query(`DELETE FROM outreach_campaigns_archive WHERE name LIKE $1`, [`${RUN}%`]);
  await pool.end();
});

describe("the two portals", () => {
  maybe()("put a page with no portal in Outreach", async () => {
    const p = await db.createPage({ handle: `${RUN}_plain`, geography: "X", state: "Gujarat", type: "state", follower_tier: "1", inventory_posts: 0, inventory_stories: 0 });
    expect(p.portal).toBe("outreach");
  });

  maybe()("list only their own pages, campaigns and posts", async () => {
    const o = await page("o1", "outreach"), m = await page("m1", "meme");
    const co = await campaign("o1", "outreach", [o.id]), cm = await campaign("m1", "meme", [m.id]);
    const po = await livePost("o1", o.id, co.id), pm = await livePost("m1", m.id, cm.id);

    expect(mine(await db.listPages(undefined, ["meme"]), [o.id, m.id])).toEqual([m.id]);
    expect(mine(await db.listPages(undefined, ["outreach"]), [o.id, m.id])).toEqual([o.id]);
    expect(mine(await db.listCampaigns(undefined, ["meme"]), [co.id, cm.id])).toEqual([cm.id]);
    expect(mine(await db.listCampaigns(undefined, ["outreach"]), [co.id, cm.id])).toEqual([co.id]);
    expect(mine(await db.listPosts({}, undefined, ["meme"]), [po.id, pm.id])).toEqual([pm.id]);
    expect(mine(await db.listPosts({}, undefined, ["outreach"]), [po.id, pm.id])).toEqual([po.id]);
    expect(mine(await db.listPosts({}, undefined, ["outreach", "meme"]), [po.id, pm.id])).toEqual([po.id, pm.id].sort());
    expect(mine(await db.listLivePostsWithPermalink({ portal: "meme" }), [po.id, pm.id])).toEqual([pm.id]);
  });

  maybe()("still narrow by state inside a portal", async () => {
    const gj = await page("gj", "meme"), rj = await page("rj", "meme", "Rajasthan"), o = await page("gjo", "outreach");
    const c = await campaign("gj", "meme", [gj.id, rj.id]);
    const scope = { kind: "states" as const, states: ["Gujarat"] };
    expect(mine(await db.listPages(scope, ["meme"]), [gj.id, rj.id, o.id])).toEqual([gj.id]);
    expect((await db.listCampaigns(scope, ["meme"])).find(x => x.id === c.id)?.assigned_page_ids).toEqual([gj.id]);
    expect(mine(await db.listCampaigns(scope, ["outreach"]), [c.id])).toEqual([]);
  });

  maybe()("refuse a campaign the other portal's pages, new or edited", async () => {
    const o = await page("o2", "outreach"), m = await page("m2", "meme");
    await expect(campaign("bad", "meme", [o.id])).rejects.toThrow(/not in Meme Pages/);
    const c = await campaign("ok", "meme", [m.id]);
    await expect(db.updateCampaign(c.id, { assigned_page_ids: [m.id, o.id] })).rejects.toThrow(/not in Meme Pages/);
  });

  maybe()("refuse a planned post on a page of the other portal's campaign", async () => {
    const o = await page("o3", "outreach"), m = await page("m3", "meme");
    const c = await campaign("posts", "outreach", [o.id]);
    await expect(db.createPostsBulk([{ page_id: m.id, campaign_id: c.id, date: "2026-12-06", type: "reel", status: "draft" }])).rejects.toThrow(/not in Outreach/);
  });

  maybe()("say which portal a duplicate page is in, and allow the same campaign name in each", async () => {
    await page("dup", "outreach");
    await expect(page("dup", "meme")).rejects.toThrow(/already in Outreach/);
    await campaign("same", "outreach", []);
    await expect(campaign("same", "meme", [])).resolves.toMatchObject({ portal: "meme" });
    await expect(campaign("same", "meme", [])).rejects.toThrow(/already exists/);
  });
});

describe("moving a page to Meme Pages", () => {
  maybe()("takes its posts, and hides it from its Outreach campaign without dropping it", async () => {
    const stays = await page("stays", "outreach"), goes = await page("goes", "outreach");
    const c = await campaign("move", "outreach", [stays.id, goes.id]);
    const post = await livePost("goes", goes.id, c.id);

    expect(await db.moveToPortal("meme", { pageIds: [goes.id] })).toEqual({ pages: 1, creators: 0, campaigns: 0 });
    const shown = async () => (await db.listCampaigns(undefined, ["outreach"])).find(x => x.id === c.id)!.assigned_page_ids;
    expect(await shown()).toEqual([stays.id]);
    expect(mine(await db.listPosts({}, undefined, ["outreach"]), [post.id])).toEqual([]);
    expect(mine(await db.listPosts({}, undefined, ["meme"]), [post.id])).toEqual([post.id]);

    // Saving the campaign from a screen that no longer lists the page must not lose it.
    await db.updateCampaign(c.id, { assigned_page_ids: [stays.id] });
    await db.moveToPortal("outreach", { pageIds: [goes.id] });
    expect((await shown()).sort()).toEqual([goes.id, stays.id].sort());
    expect(mine(await db.listPosts({}, undefined, ["outreach"]), [post.id])).toEqual([post.id]);
  });

  maybe()("keeps its posts when the Outreach campaign it was in is deleted", async () => {
    const stays = await page("del_o", "outreach"), goes = await page("del_m", "outreach");
    const c = await campaign("del", "outreach", [stays.id, goes.id]);
    const kept = await livePost("delm", goes.id, c.id), gone = await livePost("delo", stays.id, c.id);
    await db.moveToPortal("meme", { pageIds: [goes.id] });
    await db.deleteCampaign(c.id);
    const left = await pool.query(`SELECT id, campaign_id FROM outreach_posts WHERE id = ANY($1::text[])`, [[kept.id, gone.id]]);
    expect(left.rows).toEqual([{ id: kept.id, campaign_id: null }]);
  });

  maybe()("can take the campaign along, unless the name is taken there", async () => {
    const p = await page("along", "outreach");
    const c = await campaign("along", "outreach", [p.id]);
    expect(await db.moveToPortal("meme", { pageIds: [p.id], campaignIds: [c.id] })).toEqual({ pages: 1, creators: 0, campaigns: 1 });
    expect((await db.listCampaigns(undefined, ["meme"])).find(x => x.id === c.id)?.assigned_page_ids).toEqual([p.id]);

    const clash = await campaign("along", "outreach", []);
    const q = await page("along2", "outreach");
    await expect(db.moveToPortal("meme", { pageIds: [q.id], campaignIds: [clash.id] })).rejects.toThrow(/already has a campaign/);
    expect((await db.getPage(q.id))?.portal).toBe("outreach");   // all or nothing
  });
});
