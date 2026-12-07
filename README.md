# api-contract-shield

Clean-room Node.js + TypeScript library and CLI for JSON Schema subset validation, API contract breaking-change diffing, HMAC-SHA256 webhook signing/verification, and live HTTP contract smoke testing with **zero runtime npm dependencies**.

## Requirements

- Node.js `>= 24.0.0` (verified on Node.js `v26.14.0` native TypeScript type-stripping)

## Modules (`src/`)

- `src/types.ts` — Shared TypeScript interfaces for JSON schemas, API contracts, diffs, webhook signatures, and HTTP test suites.
- `src/schemaValidator.ts` — Recursive JSON Schema subset validator (`type` including `null`, `array`, `integer`, `nullable`, `required`, `properties`, `items`, `enum`, `minLength`, `maxLength`, `minimum`, `maximum`, `pattern` with safe invalid-regex error reporting, `additionalProperties`) returning structured JSON-path errors.
- `src/contractDiff.ts` — Compares two API contract JSON documents (`endpoints: [{ method, path, requestSchema, responseSchemas }]`) and classifies breaking vs non-breaking changes (contravariant request checks, covariant response checks).
- `src/webhookVerifier.ts` — Deterministic HMAC-SHA256 webhook signer (`t=<ts>,v1=<hex>`), constant-time verifier with explicit `Buffer.byteLength` guard before `crypto.timingSafeEqual`, replay-timestamp window (`maxSkewSec`), and signed fixture generator.
- `src/httpRunner.ts` — Live HTTP contract runner using `fetch` and `AbortSignal.timeout`.
- `src/cli.ts` — CLI entrypoint supporting `validate`, `diff`, `sign-webhook`, `verify-webhook`, and `test-http`.

## CLI Usage

```bash
node src/cli.ts validate --schema <schema.json> --data <data.json> [--json]
node src/cli.ts diff --before <old.json> --after <new.json> [--json]
node src/cli.ts sign-webhook --payload <file.json> --secret <secret> [--timestamp <sec>] [--json]
node src/cli.ts verify-webhook --payload <file.json> --secret <secret> --signature <header> [--max-skew <sec>] [--now <sec>] [--json]
node src/cli.ts test-http --contract <contract.json> --base-url <url> [--cases <cases.json>] [--timeout <ms>] [--json]
```

## Verification

```bash
node --test tests/*.test.ts
```

Test suites:
- `tests/schemaValidator.test.ts`
- `tests/contractDiff.test.ts`
- `tests/webhookVerifier.test.ts`
- `tests/httpRunner.test.ts`
