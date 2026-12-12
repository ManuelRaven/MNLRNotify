import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const [binary, previousBinary] = process.argv.slice(2).map((path) => resolve(path));
assert(binary, "Usage: node scripts/smoke-test.mjs <binary> [previous-binary]");
const credentials = { identity: "smoke@example.com", password: randomUUID() };
const admin = { ...credentials, identity: "admin@example.com" };
const db = await mkdtemp(join(tmpdir(), "mnlrnotify-smoke-"));

async function withServer(executable, run) {
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const address = `127.0.0.1:${listener.address().port}`;
  listener.close();
  await once(listener, "close");

  const baseURL = `http://${address}`;
  const child = spawn(executable, ["serve", `--http=${address}`, `--dir=${db}`], {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let output = "";
  let spawnError;
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { output += chunk; });
  child.on("error", (error) => { spawnError = error; });
  const closed = new Promise((done) => child.once("close", done));

  try {
    for (let attempt = 0; attempt < 60; attempt++) {
      if (spawnError) throw spawnError;
      assert.equal(child.exitCode, null, "MNLRNotify exited during startup");
      const health = await fetch(`${baseURL}/api/health`, {
        signal: AbortSignal.timeout(1000),
      }).catch(() => undefined);
      if (health?.ok) return await run(baseURL);
      await delay(250);
    }
    throw new Error("MNLRNotify did not become healthy");
  } catch (error) {
    console.error(output);
    throw error;
  } finally {
    child.kill();
    await closed;
  }
}

async function request(baseURL, path, { auth, headers, json, body, status = 200 } = {}) {
  const response = await fetch(baseURL + path, {
    method: json === undefined && body === undefined ? "GET" : "POST",
    headers: {
      ...(auth && { Authorization: auth }),
      ...(json && { "Content-Type": "application/json" }),
      ...headers,
    },
    body: json === undefined ? body : JSON.stringify(json),
    signal: AbortSignal.timeout(10000),
  });
  const text = await response.text();
  assert.equal(response.status, status, `${path.split("?")[0]}: ${text}`);
  return text;
}

async function login(baseURL, collection, identity) {
  const path = `/api/collections/${collection}/auth-with-password`;
  const { token } = JSON.parse(await request(baseURL, path, { json: identity }));
  assert(token, `missing session token for ${collection}`);
  return token;
}

async function seed(baseURL) {
  const auth = await login(baseURL, "_superusers", admin);
  const add = async (collection, json) => JSON.parse(await request(
    baseURL, `/api/collections/${collection}/records`, { auth, json },
  ));
  const owner = await add("users", {
    email: credentials.identity,
    password: credentials.password,
    passwordConfirm: credentials.password,
    verified: true,
  });
  const channel = await add("channel", { name: "Smoke test", owner: owner.id });
  const receiver = { name: "Smoke test", owner: owner.id, channels: [channel.id] };
  const gotify = await add("reciever", { ...receiver, type: "gotify" });
  const ntfy = await add("reciever", { ...receiver, type: "ntfy", token: randomUUID() });
  return { channel: channel.id, gotify: gotify.token, ntfy: ntfy.token };
}

async function sendGotify(baseURL, text, { path = "/message", ...options } = {}) {
  const result = await request(baseURL, path, { json: { message: text }, ...options });
  assert.equal(JSON.parse(result).success, true);
}

async function verify(baseURL, { channel, gotify, ntfy }, upgraded) {
  const html = await request(baseURL, "/login");
  assert.match(html, /<title>MNLRNotify<\/title>/);
  const asset = html.match(/<script[^>]+src="(\/assets\/[^"]+\.js)"/)?.[1];
  assert(asset, "production bundle is missing from the embedded page");
  await request(baseURL, asset);
  await request(baseURL, "/service-worker.js");

  const auth = await login(baseURL, "users", credentials);
  await request(baseURL, "/message", { json: { message: "Unauthorized" }, status: 401 });
  await request(baseURL, "/message", {
    json: { message: "Unknown receiver" },
    headers: { "X-Gotify-Key": randomUUID() },
    status: 404,
  });
  await request(baseURL, `/ntfy/${randomUUID()}`, { body: "Unknown receiver", status: 404 });

  await sendGotify(baseURL, "Gotify header", { headers: { "X-Gotify-Key": gotify } });
  await sendGotify(baseURL, "Gotify query", { path: `/message?token=${encodeURIComponent(gotify)}` });
  await sendGotify(baseURL, "Gotify Bearer", { auth: `Bearer ${gotify}` });
  const result = await request(baseURL, `/ntfy/${encodeURIComponent(ntfy)}`, { body: "ntfy" });
  assert.equal(JSON.parse(result).success, true);

  const messages = JSON.parse(await request(baseURL, "/api/collections/message/records", { auth }));
  const expected = ["Gotify header", "Gotify query", "Gotify Bearer", "ntfy"];
  if (upgraded) expected.push("Before upgrade");
  assert.deepEqual(messages.items.map(({ text }) => text).sort(), expected.sort());
  for (const message of messages.items) {
    assert.equal(message.channel, channel);
    assert.equal(message.deliveryState, "success");
  }
}

try {
  const firstBinary = previousBinary || binary;
  execFileSync(firstBinary, [
    "superuser", "create", admin.identity, admin.password, `--dir=${db}`,
  ], { windowsHide: true, timeout: 60000 });

  if (previousBinary) {
    const fixtures = await withServer(previousBinary, async (url) => {
      const records = await seed(url);
      await sendGotify(url, "Before upgrade", { headers: { "X-Gotify-Key": records.gotify } });
      return records;
    });
    await withServer(binary, (url) => verify(url, fixtures, true));
    console.log("Upgrade and runtime checks passed");
  } else {
    await withServer(binary, async (url) => verify(url, await seed(url), false));
    console.log("Fresh database and runtime checks passed");
  }
} finally {
  await rm(db, { recursive: true, force: true });
}
