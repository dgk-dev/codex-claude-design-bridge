#!/usr/bin/env node

import { main } from "../lib/install.js";

main(process.argv.slice(2)).catch((error) => {
  console.error(`[codex-claude-design-bridge] ${error.message}`);
  process.exitCode = 1;
});
