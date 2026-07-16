import assert from "node:assert/strict";
import test from "node:test";
import { ClawMateError } from "../errors";
import { runJsonCommand } from "./cli";

test("CLI failures redact message payloads from errors and metadata", async () => {
  const payloadMarker = "private-supervision-prompt";
  await assert.rejects(
    () => runJsonCommand(process.execPath, [
      "-e",
      "process.stderr.write(process.argv.at(-1)); process.exit(1)",
      "--",
      "--message",
      payloadMarker,
    ]),
    (error: unknown) => {
      assert.ok(error instanceof ClawMateError);
      assert.doesNotMatch(error.message, new RegExp(payloadMarker));
      assert.match(error.message, /<redacted>/);
      const details = error.details as { args?: unknown };
      assert.deepEqual(details.args, [
        "-e",
        "process.stderr.write(process.argv.at(-1)); process.exit(1)",
        "--",
        "--message",
        "<redacted>",
      ]);
      return true;
    },
  );
});

test("invalid CLI JSON redacts message payloads from captured output", async () => {
  const payloadMarker = "private-invalid-json-prompt";
  await assert.rejects(
    () => runJsonCommand(process.execPath, [
      "-e",
      "process.stdout.write(process.argv.at(-1))",
      "--",
      "--message",
      payloadMarker,
    ]),
    (error: unknown) => {
      assert.ok(error instanceof ClawMateError);
      assert.equal(error.code, "XINMO_CLI_INVALID_JSON");
      assert.doesNotMatch(JSON.stringify(error.details), new RegExp(payloadMarker));
      assert.match(JSON.stringify(error.details), /<redacted>/);
      return true;
    },
  );
});
