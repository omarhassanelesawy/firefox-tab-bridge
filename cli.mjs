#!/usr/bin/env node
import { doctor, setup } from "./installation.mjs";

const [command, ...args] = process.argv.slice(2);
const usage = "Usage: firefox-tab-bridge <setup [--repair] | doctor | serve>";

try {
  if (command === "setup" && (args.length === 0 || (args.length === 1 && args[0] === "--repair"))) {
    await setup({ repair: args.length === 1 });
  } else if (command === "doctor" && args.length === 0) {
    await doctor();
  } else if (command === "serve" && args.length === 0) {
    await import("./mcp.mjs");
  } else if (command === "--help" || command === "-h" || command === undefined) {
    console.log(usage);
  } else {
    throw new Error(usage);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
