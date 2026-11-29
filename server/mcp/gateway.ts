/* ═══════════════════════════════════════════════════════════════════════════
   NERVE MEDIA OPS MCP GATEWAY — entry point

   Run beside the Nerve API:

       npm run start:mcp          production (after `npm run build:server`)
       npm run dev:mcp            development, restarts on change

   It needs to know three things (see ./config.ts): where Nerve's API is, its
   own public address, and a signing secret of its own. It needs no database.
   ═══════════════════════════════════════════════════════════════════════════ */
import { GatewayConfigError, loadGatewayConfig } from "./config.js";
import { createGatewayApp } from "./app.js";
import { ALL_TOOLS } from "./tools/index.js";

function main() {
  let cfg;
  try { cfg = loadGatewayConfig(); }
  catch (e) {
    console.error(e instanceof GatewayConfigError ? e.message : e);
    process.exit(1);
  }
  const { app, close } = createGatewayApp(cfg);
  const server = app.listen(cfg.port, cfg.host, () => {
    console.log(`Nerve MCP gateway listening on ${cfg.host}:${cfg.port}`);
    console.log(`  public address   ${cfg.publicUrl}`);
    console.log(`  sign-in server   ${cfg.issuer}`);
    console.log(`  Nerve API        ${cfg.nerveApiBaseUrl}`);
    console.log(`  tools            ${ALL_TOOLS.length} defined (each person is offered only what they may use)`);
  });
  /* A tool call may run for several seconds; give in-flight ones time to
     finish before the process goes. */
  const stop = (signal: string) => {
    console.log(`Nerve MCP gateway: ${signal}, shutting down.`);
    server.close(() => { void close().finally(() => process.exit(0)); });
    setTimeout(() => process.exit(0), 10_000).unref();
  };
  process.on("SIGTERM", () => stop("SIGTERM"));
  process.on("SIGINT", () => stop("SIGINT"));
}

main();
