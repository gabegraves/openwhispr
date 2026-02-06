const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  bootstrapKnownHost,
  getKnownHostKeyBlobs,
  verifyHostKeyBuffer,
} = require("../src/services/sshKnownHosts");

test("bootstrapKnownHost stores valid host key lines", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "openwhispr-known-hosts-"));
  const knownHostsPath = path.join(tempDir, "known_hosts");

  const fakeScan = () =>
    "# comment\n10.0.0.140 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeHostKeyBlob12345\n";

  bootstrapKnownHost({
    knownHostsPath,
    host: "10.0.0.140",
    port: 22,
    scanner: fakeScan,
  });

  const blobs = getKnownHostKeyBlobs(knownHostsPath, "10.0.0.140", 22);
  assert.equal(blobs.size, 1);
  assert.ok(blobs.has("AAAAC3NzaC1lZDI1NTE5AAAAIFakeHostKeyBlob12345"));
});

test("bootstrapKnownHost rejects invalid scanner output", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "openwhispr-known-hosts-"));
  const knownHostsPath = path.join(tempDir, "known_hosts");

  assert.throws(() => {
    bootstrapKnownHost({
      knownHostsPath,
      host: "10.0.0.140",
      port: 22,
      scanner: () => "this is not a valid host key line",
    });
  }, /Unable to discover SSH host key/);
});

test("verifyHostKeyBuffer validates matching key and rejects mismatches", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "openwhispr-known-hosts-"));
  const knownHostsPath = path.join(tempDir, "known_hosts");
  const goodRaw = Buffer.from("openwhispr-good-host-key");
  const badRaw = Buffer.from("openwhispr-bad-host-key");
  const blob = goodRaw.toString("base64");

  fs.writeFileSync(
    knownHostsPath,
    `10.0.0.140 ssh-ed25519 ${blob}\n`,
    "utf8"
  );

  const good = Buffer.from(goodRaw);
  const bad = Buffer.from(badRaw);

  assert.equal(
    verifyHostKeyBuffer(knownHostsPath, "10.0.0.140", 22, good),
    true
  );
  assert.equal(
    verifyHostKeyBuffer(knownHostsPath, "10.0.0.140", 22, bad),
    false
  );
});
