import assert from "node:assert/strict";
import test from "node:test";
import { detectSchemaType, validateSchema } from "../src/schemaValidator.ts";
import type { JsonSchema } from "../src/types.ts";

test("detectSchemaType distinguishes null, array, integer, number, object", () => {
  assert.equal(detectSchemaType(null), "null");
  assert.equal(detectSchemaType([1, 2]), "array");
  assert.equal(detectSchemaType(42), "integer");
  assert.equal(detectSchemaType(3.14), "number");
  assert.equal(detectSchemaType({ a: 1 }), "object");
  assert.equal(detectSchemaType("hello"), "string");
  assert.equal(detectSchemaType(true), "boolean");
});

test("validateSchema validates nested objects, arrays, integers, enums, and bounds", () => {
  const schema: JsonSchema = {
    type: "object",
    required: ["id", "email", "tags", "age"],
    additionalProperties: false,
    properties: {
      id: { type: "string", pattern: "^usr_[a-z0-9]+$", minLength: 5, maxLength: 20 },
      email: { type: "string", minLength: 5 },
      role: { type: "string", enum: ["admin", "member"] },
      age: { type: "integer", minimum: 18, maximum: 120 },
      bio: { type: "string", nullable: true },
      tags: {
        type: "array",
        items: { type: "string", minLength: 2 },
      },
    },
  };

  const ok = validateSchema(
    {
      id: "usr_1002",
      email: "ameya@example.com",
      role: "admin",
      age: 22,
      bio: null,
      tags: ["backend", "qa"],
    },
    schema,
  );
  assert.equal(ok.valid, true);
  assert.equal(ok.errors.length, 0);

  const bad = validateSchema(
    {
      id: "bad!",
      email: "a@b",
      role: "guest",
      age: 22.5,
      tags: ["ok", "x"],
      extra: true,
    },
    schema,
  );
  assert.equal(bad.valid, false);
  const paths = bad.errors.map((e) => `${e.keyword}:${e.path}`);
  assert.ok(paths.includes("pattern:$.id"));
  assert.ok(paths.includes("minLength:$.id"));
  assert.ok(paths.includes("minLength:$.email"));
  assert.ok(paths.includes("enum:$.role"));
  assert.ok(paths.includes("type:$.age"));
  assert.ok(paths.includes("minLength:$.tags[1]"));
  assert.ok(paths.includes("additionalProperties:$.extra"));
});

test("validateSchema handles null type vs object and union type arrays cleanly", () => {
  const nullSchema: JsonSchema = { type: "null" };
  assert.equal(validateSchema(null, nullSchema).valid, true);
  assert.equal(validateSchema({}, nullSchema).valid, false);

  const objectSchema: JsonSchema = { type: "object" };
  assert.equal(validateSchema(null, objectSchema).valid, false);
  assert.equal(validateSchema([], objectSchema).valid, false);

  const unionSchema: JsonSchema = { type: ["integer", "null"] };
  assert.equal(validateSchema(10, unionSchema).valid, true);
  assert.equal(validateSchema(null, unionSchema).valid, true);
  assert.equal(validateSchema(10.5, unionSchema).valid, false);
});

test("validateSchema reports invalid pattern regex cleanly without throwing", () => {
  const schema: JsonSchema = {
    type: "object",
    properties: {
      code: { type: "string", pattern: "[unclosed" },
    },
  };
  const res = validateSchema({ code: "abc" }, schema);
  assert.equal(res.valid, false);
  assert.equal(res.errors.length, 1);
  assert.equal(res.errors[0].keyword, "pattern");
  assert.equal(res.errors[0].path, "$.code");
  assert.match(res.errors[0].message, /Invalid schema pattern/);
});
