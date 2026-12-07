export type JsonPrimitive = string | number | boolean | null;

export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

export type JsonObject = { [key: string]: JsonValue };

export type SchemaType =
  | "string"
  | "number"
  | "integer"
  | "boolean"
  | "object"
  | "array"
  | "null";

export interface JsonSchema {
  type?: SchemaType | SchemaType[];
  nullable?: boolean;
  required?: string[];
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
  enum?: JsonValue[];
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  pattern?: string;
  additionalProperties?: boolean | JsonSchema;
  description?: string;
}

export interface ValidationError {
  path: string;
  keyword: string;
  message: string;
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationError[];
}

export type HttpMethod =
  | "GET"
  | "POST"
  | "PUT"
  | "PATCH"
  | "DELETE"
  | "HEAD"
  | "OPTIONS";

export interface EndpointContract {
  method: HttpMethod;
  path: string;
  description?: string;
  requestSchema?: JsonSchema;
  responseSchemas?: Record<string, JsonSchema>;
}

export interface ApiContract {
  name?: string;
  version: string;
  baseUrl?: string;
  endpoints: EndpointContract[];
}

export type ContractChangeSeverity = "breaking" | "non-breaking";

export interface ContractChange {
  severity: ContractChangeSeverity;
  endpoint: string;
  path: string;
  code: string;
  message: string;
}

export interface ContractDiffResult {
  breaking: boolean;
  summary: {
    total: number;
    breaking: number;
    nonBreaking: number;
  };
  changes: ContractChange[];
}

export interface WebhookSignOptions {
  payload: string | Buffer;
  secret: string;
  timestampSec?: number;
}

export interface SignedWebhook {
  payload: string;
  timestampSec: number;
  signatureHex: string;
  signatureHeader: string;
}

export interface WebhookVerifyOptions {
  payload: string | Buffer;
  secret: string;
  signatureHeader: string;
  maxSkewSec?: number;
  nowSec?: number;
  timestampSec?: number;
}

export interface WebhookVerifyResult {
  valid: boolean;
  reason?: string;
  timestampSec?: number;
  skewSec?: number;
}

export interface WebhookFixture {
  payload: string;
  timestampSec: number;
  signatureHex: string;
  signatureHeader: string;
  headers: Record<string, string>;
}

export interface HttpTestCase {
  name?: string;
  method: HttpMethod;
  path: string;
  headers?: Record<string, string>;
  body?: unknown;
  expectedStatus?: number;
  timeoutMs?: number;
}

export interface HttpTestResult {
  name: string;
  method: HttpMethod;
  url: string;
  passed: boolean;
  status?: number;
  expectedStatus?: number;
  durationMs: number;
  errors: ValidationError[];
  errorMessage?: string;
}

export interface HttpSuiteResult {
  passed: boolean;
  total: number;
  passedCount: number;
  failedCount: number;
  results: HttpTestResult[];
}
