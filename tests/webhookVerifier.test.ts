import assert from "node:assert/strict";
import test from "node:test";
import {
  createSignedWebhookFixture,
  signWebhookPayload,
  timingSafeEqualHex,
  verifyWebhookSignature,
} from "../src/webhookVerifier.ts";

test("signWebhookPayload and verifyWebhookSignature verify valid payloads within skew", () => {
  const secret = "whsec_test_secret_123";
  const payload = JSON.stringify({ event: "invoice.paid", amount: 4900 });
  const signed = signWebhookPayload({
    payload,
    secret,
    timestampSec: 1700000100,
  });

  const verified = verifyWebhookSignature({
    payload,
    secret,
    signatureHeader: signed.signatureHeader,
    maxSkewSec: 300,
    nowSec: 1700000250,
  });
  assert.equal(verified.valid, true);
  assert.equal(verified.timestampSec, 1700000100);
  assert.equal(verified.skewSec, 150);
});

test("verifyWebhookSignature rejects expired replay timestamps and tampered payloads", () => {
  const secret = "whsec_test_secret_123";
  const fixture = createSignedWebhookFixture(
    "doc.signed",
    { docId: "doc_99" },
    secret,
    1700000000,
  );

  const stale = verifyWebhookSignature({
    payload: fixture.payload,
    secret,
    signatureHeader: fixture.signatureHeader,
    maxSkewSec: 60,
    nowSec: 1700000120,
  });
  assert.equal(stale.valid, false);
  assert.match(stale.reason ?? "", /maxSkewSec/);

  const tampered = verifyWebhookSignature({
    payload: fixture.payload.replace("doc_99", "doc_00"),
    secret,
    signatureHeader: fixture.signatureHeader,
    maxSkewSec: 300,
    nowSec: 1700000010,
  });
  assert.equal(tampered.valid, false);
  assert.match(tampered.reason ?? "", /mismatch/);
});

test("timingSafeEqualHex and verifyWebhookSignature handle mismatched signature lengths without throwing", () => {
  const secret = "whsec_length_guard";
  const payload = '{"ping":true}';
  const signed = signWebhookPayload({ payload, secret, timestampSec: 1700000000 });

  assert.equal(timingSafeEqualHex(signed.signatureHex, "short"), false);
  assert.equal(
    timingSafeEqualHex(signed.signatureHex, `${signed.signatureHex}abcd`),
    false,
  );

  const shortResult = verifyWebhookSignature({
    payload,
    secret,
    signatureHeader: "t=1700000000,v1=deadbeef",
    nowSec: 1700000005,
  });
  assert.equal(shortResult.valid, false);

  const malformedResult = verifyWebhookSignature({
    payload,
    secret,
    signatureHeader: "t=1700000000,v1=not_even_hex_length_xyz",
    nowSec: 1700000005,
  });
  assert.equal(malformedResult.valid, false);
});
