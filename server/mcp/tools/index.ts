/* ═══════════════════════════════════════════════════════════════════════════
   THE TOOL CATALOG

   Everything a connected application can do in Nerve Media Ops is one of the
   tools listed here (plus the read tools Nerve's own assistant registry
   serves, which the gateway relays). If it is not here, it does not exist.

   WHAT IS DELIBERATELY NOT HERE, and must stay out:

     execute_sql, run_query, generic_crud, call_endpoint      no generic door
     update_settings, set_module_access, grant_capability,
     change_role, create_user, delete_user, change_password   no administration
     delete_project, force_delete, bulk_*                     no deletion, no bulk
     upload_file, connect_drive, send_email                   no bytes, no credentials,
                                                              no outbound mail
     anything for Branding, Design, BrandOps, Outreach or
     the Knowledge Hub                                        Media Ops only

   server/mcp/tools/catalog.test.ts fails if a forbidden name appears.
   ═══════════════════════════════════════════════════════════════════════════ */
import type { AnyTool } from "../tooling.js";
import { coreTools } from "./core.js";
import { projectTools } from "./projects.js";
import { deliverableTools } from "./deliverables.js";
import { dailyTools } from "./daily.js";
import { equipmentTools } from "./equipment.js";
import { requestsTools } from "./requests.js";
import { smcTools } from "./smc.js";
import { creatorTools } from "./creator.js";

export const ALL_TOOLS: readonly AnyTool[] = [
  ...coreTools,
  ...projectTools,
  ...deliverableTools,
  ...dailyTools,
  ...equipmentTools,
  ...requestsTools,
  ...smcTools,
  ...creatorTools,
];
