import { appendFileSync } from "node:fs";

const logFile = "/tmp/codex-better-tabs-step-zero-stderr.log";
const originalError = console.error.bind(console);

console.error = (...args) => {
  const line = args.map((value) => (typeof value === "string" ? value : JSON.stringify(value))).join(" ");
  appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`);
  originalError(...args);
};

await import("./index.mjs");
