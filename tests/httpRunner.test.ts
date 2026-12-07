import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { runHttpContractSuite } from "../src/httpRunner.ts";
import type { ApiContract } from "../src/types.ts";

const sampleContract: ApiContract = {
  version: "1.0.0",
  endpoints: [
    {
      method: "GET",
      path: "/items",
      responseSchemas: {
        "200": {
          type: "object",
          required: ["items", "total"],
          properties: {
            items: {
              type: "array",
              items: {
                type: "object",
                required: ["id", "name"],
                properties: {
                  id: { type: "integer", minimum: 1 },
                  name: { type: "string", minLength: 1 },
                },
              },
            },
            total: { type: "integer", minimum: 0 },
          },
        },
      },
    },
    {
      method: "POST",
      path: "/items",
      requestSchema: {
        type: "object",
        required: ["name"],
        properties: { name: { type: "string", minLength: 2 } },
      },
      responseSchemas: {
        "201": {
          type: "object",
          required: ["id", "name"],
          properties: {
            id: { type: "integer" },
            name: { type: "string" },
          },
        },
      },
    },
  ],
};

test("runHttpContractSuite validates live HTTP responses and detects schema violations and timeouts", async (t) => {
  const server = http.createServer((req, res) => {
    if (req.method === "GET" && req.url === "/items") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ items: [{ id: 1, name: "Sensor" }], total: 1 }));
      return;
    }
    if (req.method === "POST" && req.url === "/items") {
      res.writeHead(201, { "content-type": "application/json" });
      // Intentionally return string id instead of integer to test contract failure on second case
      if (req.headers["x-trigger-bad"] === "1") {
        res.end(JSON.stringify({ id: "bad-id", name: "Broken" }));
      } else {
        res.end(JSON.stringify({ id: 2, name: "Gateway" }));
      }
      return;
    }
    if (req.method === "GET" && req.url === "/slow") {
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: true }));
        }
      }, 250);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  t.after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const passing = await runHttpContractSuite({
    baseUrl,
    contract: sampleContract,
    cases: [
      { method: "GET", path: "/items", expectedStatus: 200 },
      {
        method: "POST",
        path: "/items",
        body: { name: "Gateway" },
        expectedStatus: 201,
      },
    ],
  });
  assert.equal(passing.passed, true);
  assert.equal(passing.passedCount, 2);

  const failing = await runHttpContractSuite({
    baseUrl,
    contract: sampleContract,
    cases: [
      {
        name: "bad-response-schema",
        method: "POST",
        path: "/items",
        headers: { "x-trigger-bad": "1" },
        body: { name: "Broken" },
        expectedStatus: 201,
      },
      {
        name: "timeout-check",
        method: "GET",
        path: "/slow",
        timeoutMs: 40,
      },
    ],
  });
  assert.equal(failing.passed, false);
  assert.equal(failing.failedCount, 2);
  assert.equal(failing.results[0].errors[0].path, "$.id");
  assert.ok(failing.results[1].errorMessage);
});
