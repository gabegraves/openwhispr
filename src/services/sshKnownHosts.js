const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const HOST_KEY_LINE_RE =
  /^(?<hosts>\S+)\s+(?<keyType>\S+)\s+(?<keyData>[A-Za-z0-9+/=]+)(?:\s+.*)?$/;
const ALLOWED_KEY_TYPES = new Set([
  "ssh-ed25519",
  "ssh-rsa",
  "ecdsa-sha2-nistp256",
  "ecdsa-sha2-nistp384",
  "ecdsa-sha2-nistp521",
]);

function getHostCandidates(host, port) {
  if (port === 22) {
    return new Set([host]);
  }
  return new Set([host, `[${host}]:${port}`]);
}

function parseValidHostKeyLines(scanOutput) {
  const lines = [];

  for (const raw of String(scanOutput || "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }

    const match = line.match(HOST_KEY_LINE_RE);
    if (!match) {
      continue;
    }

    const { hosts, keyType, keyData } = match.groups;
    if (!ALLOWED_KEY_TYPES.has(keyType)) {
      continue;
    }

    lines.push(`${hosts} ${keyType} ${keyData}`);
  }

  return lines;
}

function getKnownHostKeyBlobs(knownHostsPath, host, port) {
  const hostKeys = new Set();
  const candidates = getHostCandidates(host, port);

  if (!fs.existsSync(knownHostsPath)) {
    return hostKeys;
  }

  let content = "";
  try {
    content = fs.readFileSync(knownHostsPath, "utf8");
  } catch {
    return hostKeys;
  }

  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const match = line.match(HOST_KEY_LINE_RE);
    if (!match) {
      continue;
    }
    const { hosts, keyType, keyData } = match.groups;
    if (!ALLOWED_KEY_TYPES.has(keyType)) {
      continue;
    }
    const listedHosts = hosts.split(",");
    if (listedHosts.some((entry) => candidates.has(entry))) {
      hostKeys.add(keyData);
    }
  }

  return hostKeys;
}

function defaultScanner(host, port) {
  const result = spawnSync("ssh-keyscan", ["-T", "5", "-p", String(port), host], {
    encoding: "utf8",
  });
  return result.stdout || "";
}

function bootstrapKnownHost({ knownHostsPath, host, port, scanner = defaultScanner }) {
  const scanOutput = scanner(host, port);
  const validLines = parseValidHostKeyLines(scanOutput);

  if (validLines.length === 0) {
    throw new Error(`Unable to discover SSH host key for ${host}:${port}`);
  }

  const dir = path.dirname(knownHostsPath);
  fs.mkdirSync(dir, { recursive: true });

  const existing = new Set();
  if (fs.existsSync(knownHostsPath)) {
    for (const line of fs.readFileSync(knownHostsPath, "utf8").split(/\r?\n/)) {
      if (line.trim()) {
        existing.add(line.trim());
      }
    }
  }

  const newLines = validLines.filter((line) => !existing.has(line));
  if (newLines.length === 0) {
    return;
  }

  const payload = newLines.map((line) => `${line}\n`).join("");
  fs.appendFileSync(knownHostsPath, payload, "utf8");
}

function ensureKnownHost({ knownHostsPath, host, port, scanner = defaultScanner }) {
  const current = getKnownHostKeyBlobs(knownHostsPath, host, port);
  if (current.size > 0) {
    return;
  }

  bootstrapKnownHost({ knownHostsPath, host, port, scanner });

  const after = getKnownHostKeyBlobs(knownHostsPath, host, port);
  if (after.size === 0) {
    throw new Error(`Host key bootstrap did not persist for ${host}:${port}`);
  }
}

function verifyHostKeyBuffer(knownHostsPath, host, port, hostKeyBuffer) {
  if (!Buffer.isBuffer(hostKeyBuffer)) {
    return false;
  }
  const expected = getKnownHostKeyBlobs(knownHostsPath, host, port);
  if (expected.size === 0) {
    return false;
  }
  const observed = hostKeyBuffer.toString("base64");
  return expected.has(observed);
}

module.exports = {
  bootstrapKnownHost,
  ensureKnownHost,
  getKnownHostKeyBlobs,
  verifyHostKeyBuffer,
  parseValidHostKeyLines,
};
