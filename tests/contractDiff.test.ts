import assert from "node:assert/strict";
import test from "node:test";
import { diffContracts } from "../src/contractDiff.ts";
import type { ApiContract } from "../src/types.ts";

const baseContract: ApiContract = {
  version: "1.0.0",
  endpoints: [
    {
      method: "POST",
      path: "/v1/orders",
      requestSchema: {
        type: "object",
        required: ["sku", "qty"],
        properties: {
          sku: { type: "string", minLength: 3 },
          qty: { type: "integer", minimum: 1 },
        },
      },
      responseSchemas: {
        "201": {
          type: "object",
          required: ["orderId", "status"],
          properties: {
            orderId: { type: "string" },
            status: { type: "string", enum: ["created", "queued"] },
          },
        },
      },
    },
    {
      method: "GET",
      path: "/v1/health",
      responseSchemas: {
        "200": {
          type: "object",
          required: ["ok"],
          properties: { ok: { type: "boolean" } },
        },
      },
    },
  ],
};

test("diffContracts allows non-breaking additions and request widenings", () => {
  const nextContract: ApiContract = {
    version: "1.1.0",
    endpoints: [
      {
        method: "POST",
        path: "/v1/orders",
        requestSchema: {
          type: "object",
          required: ["sku", "qty"],
          properties: {
            sku: { type: "string", minLength: 2 },
            qty: { type: "number", minimum: 1 },
            note: { type: "string" },
          },
        },
        responseSchemas: {
          "201": {
            type: "object",
            required: ["orderId", "status"],
            properties: {
              orderId: { type: "string" },
              status: { type: "string", enum: ["created", "queued"] },
              createdAt: { type: "string" },
            },
          },
          "400": {
            type: "object",
            required: ["error"],
            properties: { error: { type: "string" } },
          },
        },
      },
      baseContract.endpoints[1],
      {
        method: "GET",
        path: "/v1/version",
        responseSchemas: {
          "200": {
            type: "object",
            properties: { version: { type: "string" } },
          },
        },
      },
    ],
  };

  const diff = diffContracts(baseContract, nextContract);
  assert.equal(diff.breaking, false);
  assert.equal(diff.summary.breaking, 0);
  assert.ok(diff.summary.nonBreaking >= 4);
});

test("diffContracts detects breaking endpoint, request, and response changes", () => {
  const brokenContract: ApiContract = {
    version: "2.0.0",
    endpoints: [
      {
        method: "POST",
        path: "/v1/orders",
        requestSchema: {
          type: "object",
          required: ["sku", "qty", "currency"],
          properties: {
            sku: { type: "string", minLength: 3 },
            qty: { type: "string", minimum: 1 },
            currency: { type: "string" },
          },
        },
        responseSchemas: {
          "201": {
            type: "object",
            required: ["orderId"],
            properties: {
              orderId: { type: ["string", "null"] },
            },
          },
        },
      },
    ],
  };

  const diff = diffContracts(baseContract, brokenContract);
  assert.equal(diff.breaking, true);
  const breakingCodes = new Set(
    diff.changes.filter((c) => c.severity === "breaking").map((c) => c.code),
  );
  assert.ok(breakingCodes.has("ENDPOINT_REMOVED"));
  assert.ok(breakingCodes.has("REQUEST_REQUIRED_FIELD_ADDED"));
  assert.ok(breakingCodes.has("REQUEST_TYPE_NARROWED"));
  assert.ok(breakingCodes.has("RESPONSE_PROPERTY_REMOVED"));
  assert.ok(breakingCodes.has("RESPONSE_REQUIRED_FIELD_DROPPED"));
  assert.ok(breakingCodes.has("RESPONSE_TYPE_WIDENED"));
});
