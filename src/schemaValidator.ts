import type {
  JsonSchema,
  SchemaType,
  ValidationError,
  ValidationResult,
} from "./types.ts";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (typeof a !== typeof b || a === null || b === null) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) {
        return false;
      }
    }
    return true;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) {
      return false;
    }
    for (const key of keysA) {
      if (!Object.hasOwn(b, key) || !deepEqual(a[key], b[key])) {
        return false;
      }
    }
    return true;
  }
  return false;
}

export function detectSchemaType(value: unknown): SchemaType | "unknown" {
  if (value === null) {
    return "null";
  }
  if (Array.isArray(value)) {
    return "array";
  }
  if (typeof value === "string") {
    return "string";
  }
  if (typeof value === "boolean") {
    return "boolean";
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      return "unknown";
    }
    return Number.isInteger(value) ? "integer" : "number";
  }
  if (typeof value === "object") {
    return "object";
  }
  return "unknown";
}

function matchesSchemaType(value: unknown, expected: SchemaType): boolean {
  switch (expected) {
    case "null":
      return value === null;
    case "array":
      return Array.isArray(value);
    case "object":
      return isPlainObject(value);
    case "string":
      return typeof value === "string";
    case "boolean":
      return typeof value === "boolean";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
  }
}

function validateNode(
  value: unknown,
  schema: JsonSchema,
  path: string,
  errors: ValidationError[],
): void {
  if (value === undefined) {
    errors.push({
      path,
      keyword: "type",
      message: `Expected defined value at ${path}, received undefined`,
    });
    return;
  }

  if (schema.nullable === true && value === null) {
    if (schema.enum !== undefined && !schema.enum.some((item) => item === null)) {
      errors.push({
        path,
        keyword: "enum",
        message: `Value at ${path} must match one of the enum values`,
      });
    }
    return;
  }

  if (schema.type !== undefined) {
    const allowedTypes = Array.isArray(schema.type) ? schema.type : [schema.type];
    const matchesAny = allowedTypes.some((t) => matchesSchemaType(value, t));
    if (!matchesAny) {
      errors.push({
        path,
        keyword: "type",
        message: `Expected type ${allowedTypes.join(" | ")} at ${path}, got ${detectSchemaType(value)}`,
      });
      return;
    }
  }

  if (schema.enum !== undefined) {
    const inEnum = schema.enum.some((candidate) => deepEqual(value, candidate));
    if (!inEnum) {
      errors.push({
        path,
        keyword: "enum",
        message: `Value at ${path} must be one of ${JSON.stringify(schema.enum)}`,
      });
    }
  }

  if (typeof value === "string") {
    const codePointLength = Array.from(value).length;
    if (schema.minLength !== undefined && codePointLength < schema.minLength) {
      errors.push({
        path,
        keyword: "minLength",
        message: `String length ${codePointLength} at ${path} is less than minLength ${schema.minLength}`,
      });
    }
    if (schema.maxLength !== undefined && codePointLength > schema.maxLength) {
      errors.push({
        path,
        keyword: "maxLength",
        message: `String length ${codePointLength} at ${path} exceeds maxLength ${schema.maxLength}`,
      });
    }
    if (schema.pattern !== undefined) {
      let regex: RegExp | null = null;
      try {
        regex = new RegExp(schema.pattern, "u");
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        errors.push({
          path,
          keyword: "pattern",
          message: `Invalid schema pattern ${JSON.stringify(schema.pattern)} at ${path}: ${reason}`,
        });
      }
      if (regex !== null && !regex.test(value)) {
        errors.push({
          path,
          keyword: "pattern",
          message: `String at ${path} does not match pattern ${JSON.stringify(schema.pattern)}`,
        });
      }
    }
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    if (schema.minimum !== undefined && value < schema.minimum) {
      errors.push({
        path,
        keyword: "minimum",
        message: `Number ${value} at ${path} is less than minimum ${schema.minimum}`,
      });
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      errors.push({
        path,
        keyword: "maximum",
        message: `Number ${value} at ${path} exceeds maximum ${schema.maximum}`,
      });
    }
  }

  if (Array.isArray(value) && schema.items !== undefined) {
    for (let i = 0; i < value.length; i += 1) {
      validateNode(value[i], schema.items, `${path}[${i}]`, errors);
    }
  }

  if (isPlainObject(value)) {
    if (schema.required !== undefined) {
      for (const reqKey of schema.required) {
        if (!Object.hasOwn(value, reqKey)) {
          errors.push({
            path: `${path}.${reqKey}`,
            keyword: "required",
            message: `Missing required property "${reqKey}" at ${path}`,
          });
        }
      }
    }

    const properties = schema.properties ?? {};
    for (const [propName, propSchema] of Object.entries(properties)) {
      if (Object.hasOwn(value, propName)) {
        validateNode(value[propName], propSchema, `${path}.${propName}`, errors);
      }
    }

    if (schema.additionalProperties !== undefined && schema.additionalProperties !== true) {
      for (const key of Object.keys(value)) {
        if (Object.hasOwn(properties, key)) {
          continue;
        }
        if (schema.additionalProperties === false) {
          errors.push({
            path: `${path}.${key}`,
            keyword: "additionalProperties",
            message: `Additional property "${key}" is not allowed at ${path}`,
          });
        } else {
          validateNode(value[key], schema.additionalProperties, `${path}.${key}`, errors);
        }
      }
    }
  }
}

export function validateSchema(value: unknown, schema: JsonSchema): ValidationResult {
  const errors: ValidationError[] = [];
  validateNode(value, schema, "$", errors);
  return {
    valid: errors.length === 0,
    errors,
  };
}
