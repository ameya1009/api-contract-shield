import { validateSchema } from "./schemaValidator.ts";
import type {
  ApiContract,
  EndpointContract,
  HttpSuiteResult,
  HttpTestCase,
  HttpTestResult,
  ValidationError,
} from "./types.ts";

export interface HttpRunOptions {
  baseUrl: string;
  contract: ApiContract;
  cases?: HttpTestCase[];
  timeoutMs?: number;
}

function normalizeUrl(baseUrl: string, reqPath: string): string {
  const cleanBase = baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
  const cleanPath = reqPath.startsWith("/") ? reqPath : `/${reqPath}`;
  return `${cleanBase}${cleanPath}`;
}

function findEndpoint(
  contract: ApiContract,
  method: string,
  reqPath: string,
): EndpointContract | undefined {
  const pathWithoutQuery = reqPath.split("?")[0];
  const upperMethod = method.toUpperCase();
  return contract.endpoints.find(
    (ep) =>
      ep.method.toUpperCase() === upperMethod && ep.path === pathWithoutQuery,
  );
}

export async function runHttpContractSuite(
  options: HttpRunOptions,
): Promise<HttpSuiteResult> {
  const defaultTimeoutMs = options.timeoutMs ?? 5000;
  const testCases: HttpTestCase[] =
    options.cases ??
    options.contract.endpoints
      .filter((ep) => ep.method.toUpperCase() === "GET")
      .map((ep) => ({
        name: `${ep.method} ${ep.path}`,
        method: ep.method,
        path: ep.path,
      }));

  const results: HttpTestResult[] = [];

  for (const tc of testCases) {
    const name = tc.name ?? `${tc.method} ${tc.path}`;
    const url = normalizeUrl(options.baseUrl, tc.path);
    const timeoutMs = tc.timeoutMs ?? defaultTimeoutMs;
    const startMs = Date.now();
    const errors: ValidationError[] = [];

    const matchedEndpoint = findEndpoint(options.contract, tc.method, tc.path);

    if (matchedEndpoint?.requestSchema !== undefined && tc.body !== undefined) {
      const reqValidation = validateSchema(tc.body, matchedEndpoint.requestSchema);
      if (!reqValidation.valid) {
        errors.push(...reqValidation.errors);
      }
    }

    try {
      const headers: Record<string, string> = { ...(tc.headers ?? {}) };
      let body: string | undefined;
      if (tc.body !== undefined) {
        body = typeof tc.body === "string" ? tc.body : JSON.stringify(tc.body);
        if (!Object.keys(headers).some((k) => k.toLowerCase() === "content-type")) {
          headers["content-type"] = "application/json";
        }
      }

      const response = await fetch(url, {
        method: tc.method,
        headers,
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });

      const status = response.status;
      const expectedStatus = tc.expectedStatus;
      if (expectedStatus !== undefined && status !== expectedStatus) {
        errors.push({
          path: "$.status",
          keyword: "status",
          message: `Expected HTTP status ${expectedStatus}, received ${status}`,
        });
      }

      const responseSchema = matchedEndpoint?.responseSchemas?.[String(status)];
      const rawText = await response.text();

      if (responseSchema !== undefined) {
        let parsedBody: unknown;
        try {
          parsedBody = rawText.length === 0 ? null : JSON.parse(rawText);
        } catch (parseErr) {
          const reason =
            parseErr instanceof Error ? parseErr.message : String(parseErr);
          errors.push({
            path: "$",
            keyword: "json",
            message: `Response body is not valid JSON: ${reason}`,
          });
          parsedBody = undefined;
        }

        if (parsedBody !== undefined) {
          const resValidation = validateSchema(parsedBody, responseSchema);
          if (!resValidation.valid) {
            errors.push(...resValidation.errors);
          }
        }
      } else if (
        matchedEndpoint?.responseSchemas !== undefined &&
        Object.keys(matchedEndpoint.responseSchemas).length > 0 &&
        expectedStatus === undefined
      ) {
        errors.push({
          path: "$.status",
          keyword: "responseSchema",
          message: `Status ${status} is not declared in contract responseSchemas for ${tc.method} ${tc.path}`,
        });
      }

      results.push({
        name,
        method: tc.method,
        url,
        passed: errors.length === 0,
        status,
        expectedStatus,
        durationMs: Date.now() - startMs,
        errors,
      });
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      results.push({
        name,
        method: tc.method,
        url,
        passed: false,
        expectedStatus: tc.expectedStatus,
        durationMs: Date.now() - startMs,
        errors,
        errorMessage,
      });
    }
  }

  const passedCount = results.filter((r) => r.passed).length;
  return {
    passed: passedCount === results.length,
    total: results.length,
    passedCount,
    failedCount: results.length - passedCount,
    results,
  };
}
