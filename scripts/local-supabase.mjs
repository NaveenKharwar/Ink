import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const envFile = fileURLToPath(new URL("../.env", import.meta.url));

function readLocalSupabase() {
  let output;
  try {
    output = execFileSync("supabase", ["status", "-o", "env"], {
      cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"]
    });
  } catch {
    throw new Error("Local Supabase is unavailable. Install the Supabase CLI and run supabase start from the repository root.");
  }
  const settings = Object.fromEntries(
    [...output.matchAll(/^([A-Z_]+)="([^"\r\n]*)"\r?$/gm)].map(([, name, value]) => [name, value])
  );
  for (const name of ["API_URL", "DB_URL"]) {
    let host;
    try { host = new URL(settings[name]).hostname; } catch {}
    if (!["127.0.0.1", "localhost", "[::1]"].includes(host)) {
      throw new Error(`${name} from Supabase must point to a loopback address.`);
    }
  }
  return settings;
}

try {
  const [task, ...args] = process.argv.slice(2);
  if (!["web", "api", "migrate"].includes(task)) throw new Error("Expected web, api, or migrate.");
  const local = readLocalSupabase();
  const publicKey = local.PUBLISHABLE_KEY || local.ANON_KEY;
  const serviceKey = local.SECRET_KEY || local.SERVICE_ROLE_KEY;
  if (!publicKey || !serviceKey) throw new Error("Local Supabase API keys are unavailable.");

  const env = { ...process.env, SUPABASE_URL: local.API_URL, SUPABASE_ANON_KEY: publicKey };
  let command = "vite";
  let commandArgs = args;
  if (task !== "web") {
    command = "tsx";
    const envArgs = existsSync(envFile) ? [`--env-file=${envFile}`] : [];
    commandArgs = task === "api"
      ? ["watch", ...envArgs, "src/server.ts", ...args]
      : [...envArgs, "src/scripts/migrate.ts", ...args];
    Object.assign(env, {
      NODE_ENV: "development",
      APP_URL: process.env.APP_URL || "http://localhost:5173",
      DATABASE_URL: local.DB_URL,
      DATABASE_SSL_CA: "",
      DATABASE_SSL_CA_PEM: "",
      SUPABASE_SERVICE_ROLE_KEY: serviceKey
    });
    if (task === "api" && local.MAILPIT_URL) {
      try {
        if (["127.0.0.1", "localhost", "[::1]"].includes(new URL(local.MAILPIT_URL).hostname)) {
          console.log(`Mail inbox: ${local.MAILPIT_URL}`);
        }
      } catch {}
    }
  }

  const child = spawn(command, commandArgs, { env, stdio: "inherit" });
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => child.kill(signal));
  }
  child.once("error", () => {
    console.error(`Could not start ${command}. Run pnpm install first.`);
    process.exitCode = 1;
  });
  child.once("exit", (code, signal) => {
    process.exitCode = code ?? (signal === "SIGINT" ? 130 : 1);
  });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
