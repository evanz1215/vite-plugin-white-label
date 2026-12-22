// End-to-end check of the Nuxt module with real Nuxt, run by CI after `pnpm build`.
//
//   node check.mjs build   nuxt build each brand, start the built server and check
//                          the page and the public files
//   node check.mjs dev     start nuxt dev and check that edits and new public files
//                          in an inherited brand show up without a restart
//   node check.mjs         both
//
// The brands form a chain: client-a-plus extends client-a, which extends base.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const nuxtBin = path.join(root, "node_modules/nuxt/bin/nuxt.mjs");
const PORT = 3170;

const PROJECT_ROBOTS = "Allow: /";
const CLIENT_A_ROBOTS = "Disallow: /client-a-private";

/** What each brand's page and public files must contain */
const expected = {
  base: {
    title: "Base Shop",
    hero: "Base hero",
    message: "Welcome to the shop",
    chain: "base",
    footer: "Base footer",
    files: {
      "/logo.svg": "<svg",
      "/robots.txt": PROJECT_ROBOTS,
      "/shared.txt": "project",
      "/plus.txt": null,
    },
  },
  "client-a": {
    title: "Client A Shop",
    hero: "Client A hero (4 offers)",
    message: "Welcome to the shop",
    chain: "client-a > base",
    footer: "Base footer",
    files: {
      "/logo.svg": "<svg",
      "/robots.txt": CLIENT_A_ROBOTS,
      "/shared.txt": "project",
      "/plus.txt": null,
    },
  },
  "client-a-plus": {
    title: "Client A Shop",
    hero: "Client A hero (4 offers)",
    message: "Welcome, Plus member",
    chain: "client-a-plus > client-a > base",
    footer: "Base footer",
    files: {
      "/logo.svg": "<svg",
      "/robots.txt": CLIENT_A_ROBOTS,
      "/shared.txt": "project",
      "/plus.txt": "client-a-plus only",
    },
  },
};

let failures = 0;
const fail = (msg) => {
  failures++;
  console.error(`  ✗ ${msg}`);
};
const pass = (msg) => console.log(`  ✓ ${msg}`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Text of the element with this id, without tags and Vue's SSR comments */
function textById(html, id) {
  const m = html.match(
    new RegExp(`<(\\w+)[^>]*\\bid="${id}"[^>]*>([\\s\\S]*?)</\\1>`),
  );
  return (
    m &&
    m[2]
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<[^>]+>/g, "")
      .replace(/&gt;/g, ">")
      .replace(/&lt;/g, "<")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&")
      .trim()
  );
}

function page(html) {
  return {
    title: html.match(/<title>([^<]*)<\/title>/)?.[1],
    hero: textById(html, "hero"),
    message: textById(html, "message"),
    chain: textById(html, "chain"),
    footer: textById(html, "footer"),
  };
}

async function get(url) {
  try {
    const res = await fetch(url);
    return {
      status: res.status,
      type: res.headers.get("content-type") ?? "",
      text: await res.text(),
    };
  } catch {
    return { status: 0, type: "", text: "" };
  }
}

function start(args, env) {
  const child = spawn(process.execPath, [nuxtBin, ...args], {
    cwd: root,
    env: { ...process.env, NUXT_TELEMETRY_DISABLED: "1", ...env },
    // Its own process group on POSIX, so stop() ends nuxt dev's worker too
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  return { child, log: () => log };
}

/** Waits for the exit, so the next server can use the same port */
async function stop({ child }) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((r) => child.once("exit", r));
  if (process.platform === "win32")
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
  else process.kill(-child.pid, "SIGTERM");
  await Promise.race([exited, sleep(10_000)]);
}

async function waitForServer(server, url, seconds) {
  for (let i = 0; i < seconds; i++) {
    if (server.child.exitCode !== null) break;
    if ((await get(url)).status === 200) return true;
    await sleep(1000);
  }
  console.error(server.log());
  throw new Error(`no response from ${url}`);
}

/** Polls the page until check() passes, for hot updates in dev */
async function until(url, check, seconds = 30) {
  for (let i = 0; i < seconds; i++) {
    if (check(await get(url))) return true;
    await sleep(1000);
  }
  return false;
}

async function checkFiles(origin, files) {
  for (const [file, content] of Object.entries(files)) {
    const res = await get(origin + file);
    if (content === null) {
      // Without pages/, Nuxt answers every other path with the app's HTML page
      if (res.status === 404 || res.type.startsWith("text/html"))
        pass(`${file} is not served`);
      else
        fail(`${file}: expected no such file, got ${res.status} ${res.type}`);
    } else if (res.status === 200 && res.text.includes(content)) {
      pass(`${file} has "${content}"`);
    } else {
      fail(
        `${file}: expected 200 with "${content}", got ${res.status} ${JSON.stringify(res.text.slice(0, 80))}`,
      );
    }
  }
}

function checkPage(html, want) {
  const got = page(html);
  for (const key of ["title", "hero", "message", "chain", "footer"]) {
    if (got[key] === want[key]) pass(`${key}: ${got[key]}`);
    else
      fail(
        `${key}: expected ${JSON.stringify(want[key])}, got ${JSON.stringify(got[key])}`,
      );
  }
}

async function checkBuild() {
  for (const [brand, want] of Object.entries(expected)) {
    console.log(`\nnuxt build (${brand})`);
    const build = spawnSync(process.execPath, [nuxtBin, "build"], {
      cwd: root,
      env: { ...process.env, NUXT_TELEMETRY_DISABLED: "1", VITE_BRAND: brand },
      encoding: "utf8",
    });
    if (build.status !== 0) {
      console.error(build.stdout, build.stderr);
      fail(`nuxt build failed for ${brand}`);
      continue;
    }
    const prod = spawn(
      process.execPath,
      [path.join(root, ".output/server/index.mjs")],
      {
        cwd: root,
        env: { ...process.env, PORT: String(PORT), NITRO_PORT: String(PORT) },
        detached: process.platform !== "win32",
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let log = "";
    prod.stdout.on("data", (d) => (log += d));
    prod.stderr.on("data", (d) => (log += d));
    const handle = { child: prod, log: () => log };
    const origin = `http://localhost:${PORT}`;
    try {
      await waitForServer(handle, origin, 30);
      checkPage((await get(origin)).text, want);
      await checkFiles(origin, want.files);
    } finally {
      await stop(handle);
    }
  }
}

async function checkDev() {
  const brand = "client-a-plus";
  const want = expected[brand];
  const footer = path.join(root, "brands/base/components/Footer.vue");
  const original = readFileSync(footer, "utf8");
  const added = path.join(root, "brands/base/public/added-in-dev.txt");

  console.log(`\nnuxt dev (${brand})`);
  const server = start(["dev", "--port", String(PORT), "--host", "localhost"], {
    VITE_BRAND: brand,
  });
  const origin = `http://localhost:${PORT}`;
  try {
    await waitForServer(server, origin, 120);
    checkPage((await get(origin)).text, want);
    await checkFiles(origin, want.files);

    // Two levels up the chain: base → client-a → client-a-plus
    writeFileSync(
      footer,
      original.replace("Base footer", "Base footer, edited"),
    );
    if (
      await until(origin, (r) => page(r.text).footer === "Base footer, edited")
    )
      pass("an edit in base shows up in client-a-plus");
    else fail("an edit in base did not show up in client-a-plus");

    writeFileSync(added, "added in dev");
    if (
      await until(
        origin + "/added-in-dev.txt",
        (r) => r.status === 200 && r.text.includes("added in dev"),
      )
    )
      pass("a public file added to base is served");
    else fail("a public file added to base is not served");

    rmSync(added);
    if (
      await until(
        origin + "/added-in-dev.txt",
        (r) => r.status === 404 || r.type.startsWith("text/html"),
      )
    )
      pass("a public file deleted from base is no longer served");
    else fail("a public file deleted from base is still served");

    writeFileSync(footer, original);
    if (await until(origin, (r) => page(r.text).footer === "Base footer"))
      pass("restoring the edit shows up too");
    else fail("restoring the edit did not show up");
  } catch (e) {
    fail(e.message);
  } finally {
    await stop(server);
    writeFileSync(footer, original);
    rmSync(added, { force: true });
  }
}

if (!existsSync(nuxtBin)) throw new Error("run pnpm install first");
const what = process.argv[2];
if (what !== "dev") await checkBuild();
if (what !== "build") await checkDev();

if (failures) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nAll Nuxt checks passed");
