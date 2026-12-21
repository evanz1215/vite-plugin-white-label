// 把 vitest 的 coverage/coverage-summary.json 轉成 Markdown 表格,寫進 GitHub job summary
import { readFileSync } from "fs";
import path from "path";

const summary = JSON.parse(
  readFileSync("coverage/coverage-summary.json", "utf8"),
);
const metrics = ["lines", "statements", "branches", "functions"];
const pct = (m) => `${m.pct.toFixed(1)}%`;
const root = process.cwd() + path.sep;

const rows = Object.entries(summary)
  .filter(([file]) => file !== "total")
  .map(([file, m]) => [
    file.replace(root, "").replaceAll("\\", "/"),
    ...metrics.map((k) => pct(m[k])),
  ])
  .sort(([a], [b]) => (a < b ? -1 : 1));

const line = (cells) => `| ${cells.join(" | ")} |`;
console.log(
  [
    "## Coverage",
    "",
    line(["File", ...metrics.map((k) => k[0].toUpperCase() + k.slice(1))]),
    line(["---", ...metrics.map(() => "---:")]),
    line(["**Total**", ...metrics.map((k) => `**${pct(summary.total[k])}**`)]),
    ...rows.map(line),
    "",
  ].join("\n"),
);
