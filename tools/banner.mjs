// Draws the banner of README.md: node tools/banner.mjs
// tools/banner.html paints it on a canvas in a headless Chromium; this writes it to docs/readme/banner.webp.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = path => fileURLToPath(new URL(path, import.meta.url));
for (const font of ["saira", "familjen-grotesk"]) if (!existsSync(here(`../src/web/page/${font}.woff2`))) throw Error(`the font ${font}.woff2 is missing in src/web/page`);
const store = join(homedir(), ".cache/ms-playwright");
const browser = process.env.CHROME ?? readdirSync(store).filter(d => d.startsWith("chromium_headless_shell")).map(d => join(store, d, "chrome-headless-shell-linux64/chrome-headless-shell")).find(existsSync);
if (!browser) throw Error("no Chromium found: name one in CHROME");

const page = execFileSync(browser, ["--no-sandbox", "--allow-file-access-from-files", "--virtual-time-budget=15000", "--dump-dom", `file://${here("banner.html")}`], { encoding: "utf8", maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "ignore"] });
const picture = page.match(/data-picture="data:image\/webp;base64,([^"]+)"/)?.[1];
if (!picture) throw Error("the page drew nothing");
writeFileSync(here("../docs/readme/banner.webp"), Buffer.from(picture, "base64"));
console.log("wrote docs/readme/banner.webp");
