import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { normalizeTabProject } from '../src/lib/tab/format';
import { validateTabProject } from '../src/lib/tab/validate';
import type { TabProject } from '../src/types/tab';

function collectTargetFiles(args: string[]): { files: string[]; missing: string[] } {
  const files: string[] = [];
  const missing: string[] = [];

  if (args.length === 0) {
    const defaultDir = path.resolve(process.cwd(), 'tabs');
    if (!fs.existsSync(defaultDir)) {
      return { files, missing };
    }
    for (const entry of fs.readdirSync(defaultDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.tab.json')) {
        files.push(path.join(defaultDir, entry.name));
      }
    }
    files.sort();
    return { files, missing };
  }

  for (const arg of args) {
    const resolved = path.resolve(process.cwd(), arg);
    if (!fs.existsSync(resolved)) {
      missing.push(arg);
      continue;
    }
    const stat = fs.statSync(resolved);
    if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(resolved, { withFileTypes: true })) {
        if (entry.isFile() && entry.name.endsWith('.tab.json')) {
          files.push(path.join(resolved, entry.name));
        }
      }
    } else {
      files.push(resolved);
    }
  }

  return { files, missing };
}

function main(): void {
  const rawArgs = process.argv.slice(2).filter((arg) => arg !== '--');
  const { files, missing } = collectTargetFiles(rawArgs);

  let hasFailures = false;

  for (const missingPath of missing) {
    console.error(`FAIL: ${missingPath}`);
    console.error(`  - error [$]: file or directory not found`);
    hasFailures = true;
  }

  if (files.length === 0 && missing.length === 0) {
    console.log('No *.tab.json files found to validate.');
    process.exitCode = 0;
    return;
  }

  for (const filePath of files) {
    const relPath = path.relative(process.cwd(), filePath) || filePath;
    const baseName = path.basename(filePath);
    const expectedId = baseName.endsWith('.tab.json')
      ? baseName.slice(0, -'.tab.json'.length)
      : undefined;

    let parsed: unknown;
    try {
      const content = fs.readFileSync(filePath, 'utf8');
      parsed = JSON.parse(content);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`FAIL: ${relPath}`);
      console.error(`  - error [$]: invalid JSON (${msg})`);
      hasFailures = true;
      continue;
    }

    const result = validateTabProject(parsed, expectedId ? { expectedId } : undefined);
    if (!result.valid) {
      console.error(`FAIL: ${relPath}`);
      for (const issue of result.errors) {
        console.error(`  - error [${issue.path}]: ${issue.message}`);
      }
      for (const issue of result.warnings) {
        console.warn(`  - warning [${issue.path}]: ${issue.message}`);
      }
      hasFailures = true;
      continue;
    }

    const normalized = normalizeTabProject(parsed as TabProject);
    const eventCount = normalized.bars.reduce((acc, b) => acc + b.events.length, 0);
    const uncertainCount = normalized.review.uncertain.length;
    console.log(
      `OK: ${relPath} (${normalized.bars.length} bars, ${eventCount} events, ${uncertainCount} uncertain)`,
    );
    for (const issue of result.warnings) {
      console.warn(`  - warning [${issue.path}]: ${issue.message}`);
    }
  }

  if (hasFailures) {
    process.exitCode = 1;
  }
}

main();
