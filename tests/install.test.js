import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

function runNode(scriptPath, args = [], options = {}) {
  return spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: options.cwd ?? repoRoot,
    encoding: "utf8",
    env: {
      ...process.env,
      ...options.env,
    },
    input: options.input,
  });
}

test("cli help prints usage", () => {
  const result = runNode(path.join(repoRoot, "bin", "codex-claude-design-bridge.js"), ["--help"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Usage:/);
  assert.match(result.stdout, /--skills-dir <mode>/);
});

test("installer defaults fd skill to ~/.agents/skills and installs the bridge", () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-claude-design-home-"));
  const result = runNode(path.join(repoRoot, "bin", "codex-claude-design-bridge.js"), ["--yes"], {
    env: { HOME: homeDir },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.ok(fs.existsSync(path.join(homeDir, ".agents", "skills", "fd", "SKILL.md")));
  assert.ok(fs.existsSync(path.join(homeDir, ".local", "bin", "claude-design-bridge")));

  const bridgeHelp = spawnSync(path.join(homeDir, ".local", "bin", "claude-design-bridge"), ["--help"], {
    encoding: "utf8",
  });
  assert.equal(bridgeHelp.status, 0, bridgeHelp.stderr);
  assert.match(bridgeHelp.stdout, /Usage:/);
});

test("installer keeps legacy ~/.codex/skills roots when already in use", () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-claude-design-legacy-"));
  const legacySkillDir = path.join(homeDir, ".codex", "skills", "custom-skill");
  fs.mkdirSync(legacySkillDir, { recursive: true });
  fs.writeFileSync(path.join(legacySkillDir, "SKILL.md"), "custom\n");

  const result = runNode(path.join(repoRoot, "bin", "codex-claude-design-bridge.js"), ["--yes"], {
    env: { HOME: homeDir },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.ok(fs.existsSync(path.join(homeDir, ".codex", "skills", "fd", "SKILL.md")));
  assert.ok(!fs.existsSync(path.join(homeDir, ".agents", "skills", "fd", "SKILL.md")));
});

test("dry run reports actions without writing files", () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-claude-design-dry-run-"));
  const result = runNode(path.join(repoRoot, "bin", "codex-claude-design-bridge.js"), ["--dry-run", "--yes"], {
    env: { HOME: homeDir },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /dry run only/);
  assert.ok(!fs.existsSync(path.join(homeDir, ".agents", "skills", "fd", "SKILL.md")));
  assert.ok(!fs.existsSync(path.join(homeDir, ".local", "bin", "claude-design-bridge")));
});

test("installer removes stale files from the managed fd skill directory", () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-claude-design-stale-"));
  const skillDir = path.join(homeDir, ".agents", "skills", "fd");
  fs.mkdirSync(skillDir, { recursive: true });
  fs.writeFileSync(path.join(skillDir, "SKILL.md"), "old\n");
  fs.writeFileSync(path.join(skillDir, "EXTRA.txt"), "stale\n");

  const result = runNode(path.join(repoRoot, "bin", "codex-claude-design-bridge.js"), ["--yes", "--skills-dir", "user"], {
    env: { HOME: homeDir },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.ok(!fs.existsSync(path.join(skillDir, "EXTRA.txt")));
});

test("installer warns when claude CLI is missing", () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-claude-design-no-claude-"));
  const emptyBinDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-claude-design-empty-bin-"));

  const result = runNode(path.join(repoRoot, "bin", "codex-claude-design-bridge.js"), ["--yes"], {
    env: {
      HOME: homeDir,
      PATH: emptyBinDir,
    },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /claude CLI not found/);
});
