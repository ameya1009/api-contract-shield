import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { diffContracts } from "./contractDiff.ts";
import { runHttpContractSuite } from "./httpRunner.ts";
import { validateSchema } from "./schemaValidator.ts";
import { signWebhookPayload, verifyWebhookSignature } from "./webhookVerifier.ts";
import type { ApiContract, HttpTestCase, JsonSchema } from "./types.ts";

function readJsonFile<T>(filePath: string): T {
  const abs = path.resolve(filePath);
  const raw = fs.readFileSync(abs, "utf8");
  return JSON.parse(raw) as T;
}

function readTextFile(filePath: string): string {
  return fs.readFileSync(path.resolve(filePath), "utf8");
}

function getFlagValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) {
    return undefined;
  }
  return args[idx + 1];
}

function hasFlag(args: string[], flag: string): boolean {
  return args.includes(flag);
}

function usage(): string {
  return [
    "api-contract-shield — Clean-room API & webhook contract verification CLI",
    "",
    "Usage:",
    "  node src/cli.ts validate --schema <schema.json> --data <data.json> [--json]",
    "  node src/cli.ts diff --before <old.json> --after <new.json> [--json]",
    "  node src/cli.ts sign-webhook --payload <file.json> --secret <secret> [--timestamp <sec>] [--json]",
    "  node src/cli.ts verify-webhook --payload <file.json> --secret <secret> --signature <header> [--max-skew <sec>] [--now <sec>] [--json]",
    "  node src/cli.ts test-http --contract <contract.json> --base-url <url> [--cases <cases.json>] [--timeout <ms>] [--json]",
  ].join("\n");
}

export async function runCli(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (!command || command === "--help" || command === "-h") {
    console.log(usage());
    return command ? 0 : 1;
  }

  const jsonMode = hasFlag(rest, "--json");

  if (command === "validate") {
    const schemaPath = getFlagValue(rest, "--schema");
    const dataPath = getFlagValue(rest, "--data");
    if (!schemaPath || !dataPath) {
      console.error("Missing required flags: --schema <file> --data <file>");
      return 1;
    }
    const schema = readJsonFile<JsonSchema>(schemaPath);
    const data = readJsonFile<unknown>(dataPath);
    const result = validateSchema(data, schema);
    if (jsonMode) {
      console.log(JSON.stringify(result, null, 2));
    } else if (result.valid) {
      console.log(`PASS: ${dataPath} matches ${schemaPath}`);
    } else {
      console.error(`FAIL: ${result.errors.length} schema validation error(s):`);
      for (const err of result.errors) {
        console.error(`  - [${err.keyword}] ${err.path}: ${err.message}`);
      }
    }
    return result.valid ? 0 : 1;
  }

  if (command === "diff") {
    const beforePath = getFlagValue(rest, "--before");
    const afterPath = getFlagValue(rest, "--after");
    if (!beforePath || !afterPath) {
      console.error("Missing required flags: --before <file> --after <file>");
      return 1;
    }
    const before = readJsonFile<ApiContract>(beforePath);
    const after = readJsonFile<ApiContract>(afterPath);
    const result = diffContracts(before, after);
    if (jsonMode) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(
        `Contract diff: ${result.summary.total} change(s) (${result.summary.breaking} breaking, ${result.summary.nonBreaking} non-breaking)`,
      );
      for (const c of result.changes) {
        console.log(`  - [${c.severity}] ${c.endpoint} ${c.path} (${c.code}): ${c.message}`);
      }
    }
    return result.breaking ? 1 : 0;
  }

  if (command === "sign-webhook") {
    const payloadPath = getFlagValue(rest, "--payload");
    const secret = getFlagValue(rest, "--secret");
    const tsRaw = getFlagValue(rest, "--timestamp");
    if (!payloadPath || !secret) {
      console.error("Missing required flags: --payload <file> --secret <secret>");
      return 1;
    }
    const payload = readTextFile(payloadPath);
    const timestampSec = tsRaw !== undefined ? Number(tsRaw) : undefined;
    const signed = signWebhookPayload({ payload, secret, timestampSec });
    if (jsonMode) {
      console.log(JSON.stringify(signed, null, 2));
    } else {
      console.log(`timestampSec=${signed.timestampSec}`);
      console.log(`signatureHeader=${signed.signatureHeader}`);
    }
    return 0;
  }

  if (command === "verify-webhook") {
    const payloadPath = getFlagValue(rest, "--payload");
    const secret = getFlagValue(rest, "--secret");
    const signatureHeader = getFlagValue(rest, "--signature");
    const maxSkewRaw = getFlagValue(rest, "--max-skew");
    const nowRaw = getFlagValue(rest, "--now");
    if (!payloadPath || !secret || !signatureHeader) {
      console.error(
        "Missing required flags: --payload <file> --secret <secret> --signature <header>",
      );
      return 1;
    }
    const payload = readTextFile(payloadPath);
    const result = verifyWebhookSignature({
      payload,
      secret,
      signatureHeader,
      maxSkewSec: maxSkewRaw !== undefined ? Number(maxSkewRaw) : undefined,
      nowSec: nowRaw !== undefined ? Number(nowRaw) : undefined,
    });
    if (jsonMode) {
      console.log(JSON.stringify(result, null, 2));
    } else if (result.valid) {
      console.log(`PASS: Webhook signature verified (skew=${result.skewSec ?? 0}s)`);
    } else {
      console.error(`FAIL: ${result.reason ?? "Invalid webhook signature"}`);
    }
    return result.valid ? 0 : 1;
  }

  if (command === "test-http") {
    const contractPath = getFlagValue(rest, "--contract");
    const baseUrl = getFlagValue(rest, "--base-url");
    const casesPath = getFlagValue(rest, "--cases");
    const timeoutRaw = getFlagValue(rest, "--timeout");
    if (!contractPath || !baseUrl) {
      console.error("Missing required flags: --contract <file> --base-url <url>");
      return 1;
    }
    const contract = readJsonFile<ApiContract>(contractPath);
    const cases = casesPath ? readJsonFile<HttpTestCase[]>(casesPath) : undefined;
    const timeoutMs = timeoutRaw !== undefined ? Number(timeoutRaw) : undefined;
    const suite = await runHttpContractSuite({
      baseUrl,
      contract,
      cases,
      timeoutMs,
    });
    if (jsonMode) {
      console.log(JSON.stringify(suite, null, 2));
    } else {
      console.log(
        `HTTP contract suite: ${suite.passedCount}/${suite.total} passed`,
      );
      for (const r of suite.results) {
        const statusLabel = r.passed ? "PASS" : "FAIL";
        console.log(
          `  - [${statusLabel}] ${r.name} -> status=${String(r.status ?? "ERR")} (${r.durationMs}ms)`,
        );
        if (r.errorMessage) {
          console.error(`      error: ${r.errorMessage}`);
        }
        for (const err of r.errors) {
          console.error(`      [${err.keyword}] ${err.path}: ${err.message}`);
        }
      }
    }
    return suite.passed ? 0 : 1;
  }

  console.error(`Unknown command: ${command}\n\n${usage()}`);
  return 1;
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  const code = await runCli(process.argv.slice(2));
  process.exitCode = code;
}
