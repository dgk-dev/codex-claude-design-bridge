import {
  accessSync,
  chmodSync,
  constants,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { stdin as input, stdout as output } from "node:process";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(__dirname, "..");

const colors = {
  blue: "\x1b[34m",
  green: "\x1b[32m",
  reset: "\x1b[0m",
  yellow: "\x1b[33m",
};

function info(message) {
  console.log(`${colors.blue}[codex-claude-design-bridge]${colors.reset} ${message}`);
}

function success(message) {
  console.log(`${colors.green}[codex-claude-design-bridge]${colors.reset} ${message}`);
}

function warn(message) {
  console.log(`${colors.yellow}[codex-claude-design-bridge]${colors.reset} ${message}`);
}

function printUsage() {
  console.log(`
Usage:
  npx codex-claude-design-bridge [--yes] [--dry-run] [--skills-dir auto|user|legacy]

Options:
  --yes                 Skip the confirmation prompt.
  --dry-run             Show what would change without writing files.
  --skills-dir <mode>   auto (default), user (~/.agents/skills), legacy (~/.codex/skills)
  --help, -h            Show this help text.
`.trim());
}

function parseArgs(argv) {
  const options = {
    dryRun: false,
    skipPrompt: false,
    skillsDirMode: "auto",
  };

  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--yes") {
      options.skipPrompt = true;
      continue;
    }
    if (value === "--dry-run") {
      options.dryRun = true;
      continue;
    }
    if (value === "--skills-dir") {
      const nextValue = argv[index + 1];
      if (!nextValue || !["auto", "user", "legacy"].includes(nextValue)) {
        throw new Error("--skills-dir expects one of: auto, user, legacy");
      }
      options.skillsDirMode = nextValue;
      index += 1;
      continue;
    }
    if (value === "--help" || value === "-h") {
      printUsage();
      process.exit(0);
    }
    throw new Error(`unknown option: ${value}`);
  }

  return options;
}

function commandExists(command) {
  const pathEnv = process.env.PATH;
  if (!pathEnv) {
    return false;
  }

  const extensions =
    process.platform === "win32"
      ? (process.env.PATHEXT?.split(";").filter(Boolean) ?? [".EXE", ".CMD", ".BAT", ".COM"])
      : [""];

  for (const directory of pathEnv.split(path.delimiter)) {
    if (!directory) {
      continue;
    }
    for (const extension of extensions) {
      const candidate = path.join(directory, `${command}${extension}`);
      try {
        accessSync(candidate, constants.X_OK);
        return true;
      } catch {
        // keep scanning PATH
      }
    }
  }

  return false;
}

function normalizeNewlines(text) {
  return text.replace(/\r\n/g, "\n");
}

function hashFile(targetPath) {
  return readFileSync(targetPath);
}

function listRelativeFiles(rootPath) {
  const relativeFiles = [];

  function walk(currentPath) {
    const entries = readdirSync(currentPath, { withFileTypes: true })
      .sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const absolutePath = path.join(currentPath, entry.name);
      if (entry.isDirectory()) {
        walk(absolutePath);
        continue;
      }
      relativeFiles.push(path.relative(rootPath, absolutePath));
    }
  }

  walk(rootPath);
  return relativeFiles;
}

function directoriesDiffer(sourcePath, targetPath) {
  if (!existsSync(targetPath)) {
    return true;
  }

  const sourceStat = statSync(sourcePath);
  const targetStat = statSync(targetPath);
  if (!sourceStat.isDirectory() || !targetStat.isDirectory()) {
    return true;
  }

  const sourceFiles = listRelativeFiles(sourcePath);
  const targetFiles = listRelativeFiles(targetPath);
  if (JSON.stringify(sourceFiles) !== JSON.stringify(targetFiles)) {
    return true;
  }

  for (const relativeFile of sourceFiles) {
    const sourceFile = path.join(sourcePath, relativeFile);
    const targetFile = path.join(targetPath, relativeFile);
    if (!existsSync(targetFile)) {
      return true;
    }
    if (!hashFile(sourceFile).equals(hashFile(targetFile))) {
      return true;
    }
  }

  return false;
}

function copyDirectory(sourcePath, targetPath) {
  rmSync(targetPath, { force: true, recursive: true });
  cpSync(sourcePath, targetPath, { force: true, recursive: true });
}

function relativeToHome(homeDir, targetPath) {
  if (targetPath.startsWith(homeDir)) {
    return `~/${path.relative(homeDir, targetPath)}`;
  }
  return targetPath;
}

function timestampStamp() {
  return new Date().toISOString().replaceAll(":", "-");
}

function backupTarget(homeDir, backupDir, targetPath) {
  if (!existsSync(targetPath)) {
    return null;
  }

  const relativePath = targetPath.startsWith(homeDir)
    ? path.relative(homeDir, targetPath)
    : path.join("__external__", path.basename(targetPath));
  const backupPath = path.join(backupDir, relativePath);
  mkdirSync(path.dirname(backupPath), { recursive: true });
  cpSync(targetPath, backupPath, { force: true, recursive: true });
  return backupPath;
}

function actionForDirectory(sourcePath, targetPath) {
  if (!existsSync(targetPath)) {
    return "install";
  }
  return directoriesDiffer(sourcePath, targetPath) ? "update" : "skip";
}

function actionForFile(sourcePath, targetPath) {
  if (!existsSync(targetPath)) {
    return "install";
  }
  return hashFile(sourcePath).equals(hashFile(targetPath)) ? "skip" : "update";
}

function resolveLegacyAwareSkillsRoot(homeDir, mode) {
  const userSkillsDir = path.join(homeDir, ".agents", "skills");
  const legacySkillsDir = path.join(homeDir, ".codex", "skills");

  if (mode === "user") {
    return userSkillsDir;
  }
  if (mode === "legacy") {
    return legacySkillsDir;
  }

  let legacySignal = false;
  if (existsSync(legacySkillsDir)) {
    const entries = readdirSync(legacySkillsDir, { withFileTypes: true });
    legacySignal = entries.some((entry) => {
      if (entry.name.startsWith(".")) {
        return false;
      }
      if (entry.isDirectory()) {
        return existsSync(path.join(legacySkillsDir, entry.name, "SKILL.md"));
      }
      return true;
    });
  }

  return legacySignal ? legacySkillsDir : userSkillsDir;
}

function createPlan(options) {
  const homeDir = process.env.HOME ?? os.homedir();
  const codexDir = path.join(homeDir, ".codex");
  const localBinDir = path.join(homeDir, ".local", "bin");
  const skillsRoot = resolveLegacyAwareSkillsRoot(homeDir, options.skillsDirMode);

  return {
    homeDir,
    codexDir,
    localBinDir,
    skillsRoot,
    hasClaude: commandExists("claude"),
    bridge: {
      source: path.join(packageRoot, "assets", "bin", "claude-design-bridge"),
      target: path.join(localBinDir, "claude-design-bridge"),
    },
    skill: {
      source: path.join(packageRoot, "skills", "fd"),
      target: path.join(skillsRoot, "fd"),
    },
  };
}

function printPlan(plan) {
  info(`fd skill root: ${relativeToHome(plan.homeDir, plan.skillsRoot)}`);
  info(`claude CLI: ${plan.hasClaude ? "detected" : "not found in PATH"}`);
  info(`fd skill → ${actionForDirectory(plan.skill.source, plan.skill.target)} (${relativeToHome(plan.homeDir, plan.skill.target)})`);
  info(`bridge → ${actionForFile(plan.bridge.source, plan.bridge.target)} (${relativeToHome(plan.homeDir, plan.bridge.target)})`);
}

async function confirmInstall(skipPrompt) {
  if (skipPrompt) {
    return true;
  }

  const rl = readline.createInterface({ input, output });
  try {
    const answer = await rl.question("Proceed with codex-claude-design-bridge install? [y/N] ");
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

function installFile(sourcePath, targetPath) {
  mkdirSync(path.dirname(targetPath), { recursive: true });
  cpSync(sourcePath, targetPath, { force: true });
  chmodSync(targetPath, 0o755);
}

function applyPlan(plan) {
  const backupDir = path.join(plan.codexDir, "backups", "codex-claude-design-bridge", timestampStamp());
  const backups = [];

  if (actionForDirectory(plan.skill.source, plan.skill.target) !== "skip") {
    const backup = backupTarget(plan.homeDir, backupDir, plan.skill.target);
    if (backup) {
      backups.push(backup);
    }
    mkdirSync(path.dirname(plan.skill.target), { recursive: true });
    copyDirectory(plan.skill.source, plan.skill.target);
  }

  if (actionForFile(plan.bridge.source, plan.bridge.target) !== "skip") {
    const backup = backupTarget(plan.homeDir, backupDir, plan.bridge.target);
    if (backup) {
      backups.push(backup);
    }
    installFile(plan.bridge.source, plan.bridge.target);
  }

  if (backups.length > 0) {
    info(`backup location: ${relativeToHome(plan.homeDir, backupDir)}`);
  }
}

function printNextSteps(plan) {
  success("install complete");
  if (plan.hasClaude) {
    info("claude CLI detected. `/fd` can delegate the first design pass through Claude.");
  } else {
    warn("claude CLI not found. Install or authenticate Claude Code, then `claude-design-bridge fd --help` should work.");
  }
  info("next: restart Codex if it was already running, then use `/fd` on a frontend task.");
  info(`sanity check: ${relativeToHome(plan.homeDir, plan.bridge.target)} --help`);
}

export async function main(argv = []) {
  const options = parseArgs(argv);
  const plan = createPlan(options);

  printPlan(plan);
  if (options.dryRun) {
    info("dry run only; no files were written.");
    return;
  }

  const confirmed = await confirmInstall(options.skipPrompt);
  if (!confirmed) {
    warn("install cancelled");
    return;
  }

  applyPlan(plan);
  printNextSteps(plan);
}
