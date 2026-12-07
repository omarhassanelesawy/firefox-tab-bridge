import { runNativeHost } from "./bridge.mjs";

runNativeHost().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
