import type {
  ApiContract,
  ContractChange,
  ContractDiffResult,
  EndpointContract,
  JsonSchema,
  SchemaType,
} from "./types.ts";

type DiffMode = "request" | "response";

function endpointKey(endpoint: EndpointContract): string {
  return `${endpoint.method.toUpperCase()} ${endpoint.path}`;
}

function resolveTypeSet(schema: JsonSchema): Set<SchemaType> | null {
  if (schema.type === undefined) {
    return null;
  }
  const list = Array.isArray(schema.type) ? schema.type : [schema.type];
  const set = new Set<SchemaType>(list);
  if (schema.nullable === true) {
    set.add("null");
  }
  return set;
}

function isSubtype(narrower: SchemaType, wider: SchemaType): boolean {
  if (narrower === wider) {
    return true;
  }
  return narrower === "integer" && wider === "number";
}

function isTypeSubset(sub: Set<SchemaType>, sup: Set<SchemaType>): boolean {
  for (const t of sub) {
    let covered = false;
    for (const candidate of sup) {
      if (isSubtype(t, candidate)) {
        covered = true;
        break;
      }
    }
    if (!covered) {
      return false;
    }
  }
  return true;
}

function formatTypeSet(types: Set<SchemaType> | null): string {
  if (types === null) {
    return "<any>";
  }
  return Array.from(types).sort().join(" | ");
}

function diffSchemas(
  before: JsonSchema,
  after: JsonSchema,
  endpoint: string,
  path: string,
  mode: DiffMode,
  changes: ContractChange[],
): void {
  const beforeTypes = resolveTypeSet(before);
  const afterTypes = resolveTypeSet(after);

  if (beforeTypes !== null || afterTypes !== null) {
    if (beforeTypes !== null && afterTypes !== null) {
      const sameSet =
        beforeTypes.size === afterTypes.size &&
        Array.from(beforeTypes).every((t) => afterTypes.has(t));

      if (!sameSet) {
        if (mode === "request") {
          // Request schema is contravariant: after must accept everything before accepted.
          const widenedOnly = isTypeSubset(beforeTypes, afterTypes);
          changes.push({
            severity: widenedOnly ? "non-breaking" : "breaking",
            endpoint,
            path,
            code: widenedOnly ? "REQUEST_TYPE_WIDENED" : "REQUEST_TYPE_NARROWED",
            message: `Request type changed from ${formatTypeSet(beforeTypes)} to ${formatTypeSet(afterTypes)}`,
          });
        } else {
          // Response schema is covariant: after must only emit values before allowed.
          const narrowedOnly = isTypeSubset(afterTypes, beforeTypes);
          changes.push({
            severity: narrowedOnly ? "non-breaking" : "breaking",
            endpoint,
            path,
            code: narrowedOnly ? "RESPONSE_TYPE_NARROWED" : "RESPONSE_TYPE_WIDENED",
            message: `Response type changed from ${formatTypeSet(beforeTypes)} to ${formatTypeSet(afterTypes)}`,
          });
        }
      }
    } else {
      const breaking =
        (mode === "request" && beforeTypes === null && afterTypes !== null) ||
        (mode === "response" && beforeTypes !== null && afterTypes === null);
      changes.push({
        severity: breaking ? "breaking" : "non-breaking",
        endpoint,
        path,
        code: breaking ? "TYPE_CONSTRAINT_INCOMPATIBLE" : "TYPE_CONSTRAINT_RELAXED",
        message: `Schema type constraint changed from ${formatTypeSet(beforeTypes)} to ${formatTypeSet(afterTypes)}`,
      });
    }
  } else if (Boolean(before.nullable) !== Boolean(after.nullable)) {
    const becameNullable = Boolean(after.nullable);
    const breaking =
      (mode === "request" && !becameNullable) ||
      (mode === "response" && becameNullable);
    changes.push({
      severity: breaking ? "breaking" : "non-breaking",
      endpoint,
      path,
      code: breaking ? "NULLABILITY_INCOMPATIBLE" : "NULLABILITY_COMPATIBLE",
      message: `Nullability changed from ${Boolean(before.nullable)} to ${Boolean(after.nullable)}`,
    });
  }

  // Required fields
  const beforeReq = new Set(before.required ?? []);
  const afterReq = new Set(after.required ?? []);
  for (const field of afterReq) {
    if (!beforeReq.has(field)) {
      changes.push({
        severity: mode === "request" ? "breaking" : "non-breaking",
        endpoint,
        path: `${path}.${field}`,
        code:
          mode === "request"
            ? "REQUEST_REQUIRED_FIELD_ADDED"
            : "RESPONSE_REQUIRED_FIELD_ADDED",
        message: `Field "${field}" became required in ${mode} schema`,
      });
    }
  }
  for (const field of beforeReq) {
    if (!afterReq.has(field)) {
      changes.push({
        severity: mode === "response" ? "breaking" : "non-breaking",
        endpoint,
        path: `${path}.${field}`,
        code:
          mode === "response"
            ? "RESPONSE_REQUIRED_FIELD_DROPPED"
            : "REQUEST_REQUIRED_FIELD_REMOVED",
        message: `Field "${field}" is no longer required in ${mode} schema`,
      });
    }
  }

  // Properties
  const beforeProps = before.properties ?? {};
  const afterProps = after.properties ?? {};
  for (const propName of Object.keys(beforeProps)) {
    if (!Object.hasOwn(afterProps, propName)) {
      const breaking =
        mode === "response" ||
        (mode === "request" && after.additionalProperties === false);
      changes.push({
        severity: breaking ? "breaking" : "non-breaking",
        endpoint,
        path: `${path}.${propName}`,
        code:
          mode === "response"
            ? "RESPONSE_PROPERTY_REMOVED"
            : breaking
              ? "REQUEST_PROPERTY_REMOVED_DISALLOWED"
              : "REQUEST_PROPERTY_REMOVED",
        message: `Property "${propName}" was removed from ${mode} schema`,
      });
    } else {
      diffSchemas(
        beforeProps[propName],
        afterProps[propName],
        endpoint,
        `${path}.${propName}`,
        mode,
        changes,
      );
    }
  }

  for (const propName of Object.keys(afterProps)) {
    if (!Object.hasOwn(beforeProps, propName)) {
      changes.push({
        severity: "non-breaking",
        endpoint,
        path: `${path}.${propName}`,
        code:
          mode === "request"
            ? "REQUEST_PROPERTY_ADDED"
            : "RESPONSE_PROPERTY_ADDED",
        message: `Property "${propName}" was added to ${mode} schema`,
      });
    }
  }

  // Array items
  if (before.items !== undefined && after.items !== undefined) {
    diffSchemas(before.items, after.items, endpoint, `${path}[]`, mode, changes);
  } else if (before.items === undefined && after.items !== undefined && mode === "request") {
    changes.push({
      severity: "breaking",
      endpoint,
      path: `${path}[]`,
      code: "REQUEST_ITEMS_CONSTRAINT_ADDED",
      message: "Array items schema was added in request",
    });
  } else if (before.items !== undefined && after.items === undefined && mode === "response") {
    changes.push({
      severity: "breaking",
      endpoint,
      path: `${path}[]`,
      code: "RESPONSE_ITEMS_CONSTRAINT_REMOVED",
      message: "Array items schema was removed in response",
    });
  }

  // Numeric & string bounds
  if (before.minimum !== undefined || after.minimum !== undefined) {
    if (before.minimum !== after.minimum) {
      const tightened =
        (before.minimum === undefined && after.minimum !== undefined) ||
        (before.minimum !== undefined &&
          after.minimum !== undefined &&
          after.minimum > before.minimum);
      const relaxed =
        (before.minimum !== undefined && after.minimum === undefined) ||
        (before.minimum !== undefined &&
          after.minimum !== undefined &&
          after.minimum < before.minimum);
      const breaking =
        (mode === "request" && tightened) || (mode === "response" && relaxed);
      changes.push({
        severity: breaking ? "breaking" : "non-breaking",
        endpoint,
        path,
        code: "MINIMUM_CHANGED",
        message: `minimum changed from ${String(before.minimum)} to ${String(after.minimum)}`,
      });
    }
  }

  if (before.maximum !== undefined || after.maximum !== undefined) {
    if (before.maximum !== after.maximum) {
      const tightened =
        (before.maximum === undefined && after.maximum !== undefined) ||
        (before.maximum !== undefined &&
          after.maximum !== undefined &&
          after.maximum < before.maximum);
      const relaxed =
        (before.maximum !== undefined && after.maximum === undefined) ||
        (before.maximum !== undefined &&
          after.maximum !== undefined &&
          after.maximum > before.maximum);
      const breaking =
        (mode === "request" && tightened) || (mode === "response" && relaxed);
      changes.push({
        severity: breaking ? "breaking" : "non-breaking",
        endpoint,
        path,
        code: "MAXIMUM_CHANGED",
        message: `maximum changed from ${String(before.maximum)} to ${String(after.maximum)}`,
      });
    }
  }

  if (before.minLength !== undefined || after.minLength !== undefined) {
    if (before.minLength !== after.minLength) {
      const tightened =
        (before.minLength === undefined && after.minLength !== undefined) ||
        (before.minLength !== undefined &&
          after.minLength !== undefined &&
          after.minLength > before.minLength);
      const relaxed =
        (before.minLength !== undefined && after.minLength === undefined) ||
        (before.minLength !== undefined &&
          after.minLength !== undefined &&
          after.minLength < before.minLength);
      const breaking =
        (mode === "request" && tightened) || (mode === "response" && relaxed);
      changes.push({
        severity: breaking ? "breaking" : "non-breaking",
        endpoint,
        path,
        code: "MIN_LENGTH_CHANGED",
        message: `minLength changed from ${String(before.minLength)} to ${String(after.minLength)}`,
      });
    }
  }

  if (before.maxLength !== undefined || after.maxLength !== undefined) {
    if (before.maxLength !== after.maxLength) {
      const tightened =
        (before.maxLength === undefined && after.maxLength !== undefined) ||
        (before.maxLength !== undefined &&
          after.maxLength !== undefined &&
          after.maxLength < before.maxLength);
      const relaxed =
        (before.maxLength !== undefined && after.maxLength === undefined) ||
        (before.maxLength !== undefined &&
          after.maxLength !== undefined &&
          after.maxLength > before.maxLength);
      const breaking =
        (mode === "request" && tightened) || (mode === "response" && relaxed);
      changes.push({
        severity: breaking ? "breaking" : "non-breaking",
        endpoint,
        path,
        code: "MAX_LENGTH_CHANGED",
        message: `maxLength changed from ${String(before.maxLength)} to ${String(after.maxLength)}`,
      });
    }
  }

  // Enum changes
  if (before.enum !== undefined && after.enum !== undefined) {
    const beforeSet = new Set(before.enum.map((v) => JSON.stringify(v)));
    const afterSet = new Set(after.enum.map((v) => JSON.stringify(v)));
    for (const item of beforeSet) {
      if (!afterSet.has(item)) {
        changes.push({
          severity: mode === "request" ? "breaking" : "non-breaking",
          endpoint,
          path,
          code: "ENUM_VALUE_REMOVED",
          message: `Enum value ${item} removed from ${mode} schema`,
        });
      }
    }
    for (const item of afterSet) {
      if (!beforeSet.has(item)) {
        changes.push({
          severity: mode === "response" ? "breaking" : "non-breaking",
          endpoint,
          path,
          code: "ENUM_VALUE_ADDED",
          message: `Enum value ${item} added to ${mode} schema`,
        });
      }
    }
  }

  // Pattern change
  if (before.pattern !== after.pattern) {
    changes.push({
      severity: "breaking",
      endpoint,
      path,
      code: "PATTERN_CHANGED",
      message: `Pattern changed from ${String(before.pattern)} to ${String(after.pattern)}`,
    });
  }

  // additionalProperties change
  if (
    mode === "request" &&
    before.additionalProperties !== false &&
    after.additionalProperties === false
  ) {
    changes.push({
      severity: "breaking",
      endpoint,
      path,
      code: "REQUEST_ADDITIONAL_PROPERTIES_DISALLOWED",
      message: "additionalProperties changed to false in request schema",
    });
  }
}

export function diffContracts(
  before: ApiContract,
  after: ApiContract,
): ContractDiffResult {
  const changes: ContractChange[] = [];
  const beforeMap = new Map<string, EndpointContract>();
  const afterMap = new Map<string, EndpointContract>();

  for (const ep of before.endpoints) {
    beforeMap.set(endpointKey(ep), ep);
  }
  for (const ep of after.endpoints) {
    afterMap.set(endpointKey(ep), ep);
  }

  for (const [key, beforeEp] of beforeMap.entries()) {
    const afterEp = afterMap.get(key);
    if (afterEp === undefined) {
      changes.push({
        severity: "breaking",
        endpoint: key,
        path: "$",
        code: "ENDPOINT_REMOVED",
        message: `Endpoint ${key} was removed`,
      });
      continue;
    }

    if (beforeEp.requestSchema === undefined && afterEp.requestSchema !== undefined) {
      const hasRequired = (afterEp.requestSchema.required?.length ?? 0) > 0;
      const strictAdditional = afterEp.requestSchema.additionalProperties === false;
      const breaking = hasRequired || strictAdditional;
      changes.push({
        severity: breaking ? "breaking" : "non-breaking",
        endpoint: key,
        path: "$.request",
        code: breaking ? "REQUEST_SCHEMA_ADDED_RESTRICTIVE" : "REQUEST_SCHEMA_ADDED",
        message: `Request schema added to ${key}`,
      });
    } else if (beforeEp.requestSchema !== undefined && afterEp.requestSchema === undefined) {
      changes.push({
        severity: "non-breaking",
        endpoint: key,
        path: "$.request",
        code: "REQUEST_SCHEMA_REMOVED",
        message: `Request schema removed from ${key}`,
      });
    } else if (beforeEp.requestSchema !== undefined && afterEp.requestSchema !== undefined) {
      diffSchemas(
        beforeEp.requestSchema,
        afterEp.requestSchema,
        key,
        "$.request",
        "request",
        changes,
      );
    }

    const beforeResp = beforeEp.responseSchemas ?? {};
    const afterResp = afterEp.responseSchemas ?? {};
    for (const statusCode of Object.keys(beforeResp)) {
      if (!Object.hasOwn(afterResp, statusCode)) {
        changes.push({
          severity: "breaking",
          endpoint: key,
          path: `$.responses.${statusCode}`,
          code: "RESPONSE_STATUS_REMOVED",
          message: `Response schema for status ${statusCode} was removed from ${key}`,
        });
      } else {
        diffSchemas(
          beforeResp[statusCode],
          afterResp[statusCode],
          key,
          `$.responses.${statusCode}`,
          "response",
          changes,
        );
      }
    }

    for (const statusCode of Object.keys(afterResp)) {
      if (!Object.hasOwn(beforeResp, statusCode)) {
        changes.push({
          severity: "non-breaking",
          endpoint: key,
          path: `$.responses.${statusCode}`,
          code: "RESPONSE_STATUS_ADDED",
          message: `Response schema for status ${statusCode} was added to ${key}`,
        });
      }
    }
  }

  for (const key of afterMap.keys()) {
    if (!beforeMap.has(key)) {
      changes.push({
        severity: "non-breaking",
        endpoint: key,
        path: "$",
        code: "ENDPOINT_ADDED",
        message: `Endpoint ${key} was added`,
      });
    }
  }

  const breakingCount = changes.filter((c) => c.severity === "breaking").length;
  return {
    breaking: breakingCount > 0,
    summary: {
      total: changes.length,
      breaking: breakingCount,
      nonBreaking: changes.length - breakingCount,
    },
    changes,
  };
}
