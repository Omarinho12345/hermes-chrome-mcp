#!/usr/bin/env node
// Quick MCP stdio test client for hermes-chrome-mcp (same pattern as the discord driver).
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const REPO = process.env.REPO || process.cwd();
const calls = [];
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i += 2) {
  calls.push({ name: args[i], arguments: args[i + 1] ? JSON.parse(args[i + 1]) : {} });
}

const child = spawn("node", ["dist/index.js"], {
  cwd: REPO,
  env: { ...process.env, CHROME_USER_DATA_DIR: "C:\\Users\\omaro\\AppData\\Local\\Google\\Chrome\\User Data", CHROME_PROFILE_DIRECTORY: "Default", HEADLESS: "false" },
  stdio: ["pipe", "pipe", "inherit"],
});
const rl = createInterface({ input: child.stdout });
const pending = new Map();
let nextId = 1;
const send = (o) => child.stdin.write(JSON.stringify(o) + "\n");
const request = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    send({ jsonrpc: "2.0", id, method, params });
    setTimeout(() => pending.delete(id) && reject(new Error(`Timeout: ${method}`)), 300000);
  });
rl.on("line", (line) => {
  let msg; try { msg = JSON.parse(line); } catch { return; }
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
  }
});

(async () => {
  try {
    await request("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1.0" } });
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    for (const c of calls) {
      try {
        const res = await request("tools/call", c);
        console.log(`\n===== ${c.name} =====\n${(res.content || []).map((x) => x.text || "").join("\n") || "(no text)"}`);
      } catch (e) {
        console.log(`\n===== ${c.name} =====\nERROR: ${e.message.slice(0, 1500)}`);
      }
    }
  } catch (e) {
    console.error("FATAL:", e.message);
  } finally {
    child.kill();
    process.exit(0);
  }
})();
