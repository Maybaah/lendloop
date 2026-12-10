#!/usr/bin/env node
// Imports the LendLoop credentials and workflows into the running n8n container.
// Secrets are read from n8n/.env and piped straight into `n8n import:credentials`,
// which encrypts them with N8N_ENCRYPTION_KEY; they are never written to the repo
// or kept in the container's environment.
//
// Usage (from the n8n/ folder, after `docker compose up -d`):  node setup.mjs

import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const DEFAULT_CONVEX_SITE_URL = "http://host.docker.internal:3211";

function readEnv(file) {
  const env = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match) env[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
  return env;
}

function required(env, key) {
  const value = env[key];
  if (!value) {
    console.error(`Missing ${key} in n8n/.env`);
    process.exit(1);
  }
  return value;
}

function importIntoN8n(kind, json) {
  const result = spawnSync(
    "docker",
    [
      "compose",
      "exec",
      "-T",
      "n8n",
      "sh",
      "-c",
      `umask 077 && cat > /tmp/lendloop-import.json && n8n import:${kind} --input=/tmp/lendloop-import.json; status=$?; rm -f /tmp/lendloop-import.json; exit $status`,
    ],
    { cwd: here, input: JSON.stringify(json), stdio: ["pipe", "inherit", "inherit"] },
  );
  if (result.status !== 0) {
    console.error(`n8n import:${kind} failed (exit ${result.status ?? result.error?.message}).`);
    process.exit(1);
  }
}

const env = readEnv(join(here, ".env"));
const convexSiteUrl = required(env, "LENDLOOP_CONVEX_SITE_URL").replace(/\/+$/, "");

importIntoN8n("credentials", [
  {
    id: "LLhmacConvex2n8n",
    name: "LendLoop HMAC (Convex to n8n)",
    type: "crypto",
    data: { hmacSecret: required(env, "CONVEX_TO_N8N_HMAC_SECRET") },
  },
  {
    id: "LLhmacN8n2Convex",
    name: "LendLoop HMAC (n8n to Convex)",
    type: "crypto",
    data: { hmacSecret: required(env, "N8N_TO_CONVEX_HMAC_SECRET") },
  },
]);
console.log("Imported 2 credentials.");

const workflowDir = join(here, "workflows");
const workflows = readdirSync(workflowDir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => readFileSync(join(workflowDir, f), "utf8").replaceAll(DEFAULT_CONVEX_SITE_URL, convexSiteUrl))
  .map((text) => JSON.parse(text));
importIntoN8n("workflow", workflows);
console.log(`Imported ${workflows.length} workflows (Convex at ${convexSiteUrl}).`);
console.log("Open http://localhost:5678 and activate the notification and reminder workflows.");
