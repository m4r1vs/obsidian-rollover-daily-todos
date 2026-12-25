// Copies the built plugin into a vault: node install.mjs <vault>
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const vault = process.argv[2];
if (!vault || !existsSync(join(vault, ".obsidian"))) {
  console.error("Usage: pnpm install-vault <vault>");
  process.exit(1);
}
const { id } = JSON.parse(readFileSync("manifest.json", "utf8"));
const target = join(vault, ".obsidian/plugins", id);
mkdirSync(target, { recursive: true });
for (const file of ["main.js", "manifest.json"]) copyFileSync(file, join(target, file));
console.log(`Installed into ${target}`);
