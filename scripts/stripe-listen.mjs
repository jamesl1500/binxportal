#!/usr/bin/env node
/**
 * Forwards Stripe test webhooks to the local API (`pnpm stripe:webhook`).
 *
 * Uses the STRIPE_SECRET_KEY from apps/binx-api/.env rather than whichever
 * account the Stripe CLI is logged in to: with the wrong login, the listener
 * looks healthy but no Binx event ever arrives.
 *
 * Two listeners, because v2 account events (an agency finishing onboarding)
 * are "thin" events that go to their own route. The CLI gives both the same
 * signing secret.
 */
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const API = process.env.STRIPE_FORWARD_API ?? "localhost:8000";
const envFile = fileURLToPath(new URL("../apps/binx-api/.env", import.meta.url));
const env = parseEnv(readFileSync(envFile, "utf8"));
const key = env.STRIPE_SECRET_KEY;

if (!/^(sk|rk)_test_/.test(key ?? "")) {
  console.error("Set a test-mode STRIPE_SECRET_KEY in apps/binx-api/.env first.");
  process.exit(1);
}

const options = { env: { ...process.env, STRIPE_API_KEY: key } };
const secret = execFileSync("stripe", ["listen", "--print-secret"], { ...options, encoding: "utf8" }).trim();
const stale = [
  "STRIPE_WEBHOOK_SECRET",
  "STRIPE_CONNECT_WEBHOOK_SECRET",
  "STRIPE_CONNECT_ACCOUNT_WEBHOOK_SECRET",
].filter((name) => env[name] !== secret);
if (stale.length > 0) {
  console.warn(
    `\n! The API will reject these events until you set, in apps/binx-api/.env:\n\n` +
      stale.map((name) => `    ${name}=${secret}`).join("\n") +
      `\n\n  then restart the API.\n`,
  );
}

const ACCOUNT_EVENTS = [
  "v2.core.account.updated",
  "v2.core.account[configuration.merchant].updated",
  "v2.core.account[configuration.merchant].capability_status_updated",
  "v2.core.account[requirements].updated",
];

const listeners = [
  [
    "--all-snapshot",
    "--forward-to", `${API}/webhooks/stripe/platform`,
    "--forward-connect-to", `${API}/webhooks/stripe/connect`,
  ],
  ["--events", ACCOUNT_EVENTS.join(","), "--forward-to", `${API}/webhooks/stripe/connect-account`],
].map((args) => spawn("stripe", ["listen", ...args], { ...options, stdio: ["ignore", "inherit", "inherit"] }));

const stop = (code) => {
  for (const listener of listeners) listener.kill();
  process.exit(code);
};
for (const listener of listeners) listener.on("exit", (code) => stop(code ?? 1));
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
