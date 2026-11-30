// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectTestDatabase } from "../test-db.js";
import type { Actor, Stack } from "./__testkit__/harness.js";

const PX = "zmg";
let pool: import("pg").Pool, dbUp = false, stack: Stack;
let kit: typeof import("./__testkit__/harness.js");
const A: Record<string, Actor> = {
  admin: { id: `${PX}-admin`, role: "admin", team: "media", name: "ZMG Admin" },
  member: { id: `${PX}-member`, role: "user", team: "media", name: "ZMG Member" },
};
{ const t = await connectTestDatabase(); pool = t.pool; dbUp = t.dbUp; }
const maybe = dbUp ? describe : describe.skip;

async function cleanup() {
  await kit.cleanupMcp(pool, PX);
  await pool.query(`DELETE FROM mo_audit_logs WHERE actor_id LIKE $1`, [`${PX}-%`]);
  await pool.query(`DELETE FROM mo_user_profiles WHERE user_id LIKE $1`, [`${PX}-%`]);
  await pool.query(`DELETE FROM users WHERE id LIKE $1`, [`${PX}-%`]);
}

maybe("MCP gateway — smoke", () => {
  beforeAll(async () => {
    kit = await import("./__testkit__/harness.js");
    await cleanup();
    await kit.seedActors(pool, Object.values(A));
    stack = await kit.bootStack({ pool, actors: A });
  }, 60_000);
  afterAll(async () => { await stack?.close(); await cleanup(); });

  it("signs in, lists tools and answers whoami", async () => {
    const { access } = await stack.connect("admin");
    const c = await stack.client(access);
    const tools = await c.tools();
    console.log("TOOLS", tools.length, tools.join(" "));
    expect(tools).toContain("nerve_whoami");
    const who = await c.call("nerve_whoami");
    console.log("WHO", JSON.stringify(who.data).slice(0, 600));
    expect(who.isError).toBe(false);
    expect((who.data.user as { id: string }).id).toBe(A.admin.id);
    const lk = await c.call("get_lookups");
    console.log("LOOKUPS", JSON.stringify(lk.data).slice(0, 300));
    expect(lk.isError).toBe(false);
    const sp = await c.call("search_projects", { limit: 3 });
    console.log("PROJECTS", JSON.stringify(sp.data).slice(0, 400));
    expect(sp.isError).toBe(false);
    await c.close();
  }, 60_000);
});
