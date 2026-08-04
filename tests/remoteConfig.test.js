const test = require("node:test");
const assert = require("node:assert/strict");

test("remoteConfig reflects env changes after module load", () => {
  const originalEnabled = process.env.OPENWISPR_REMOTE_ENABLED;
  const modulePath = require.resolve("../src/config/remoteConfig");

  try {
    process.env.OPENWISPR_REMOTE_ENABLED = "false";
    delete require.cache[modulePath];

    const { remoteConfig } = require("../src/config/remoteConfig");

    assert.equal(
      remoteConfig.enabled,
      false,
      "expected remoteConfig.enabled false when env is false"
    );

    process.env.OPENWISPR_REMOTE_ENABLED = "true";

    assert.equal(
      remoteConfig.enabled,
      true,
      "expected remoteConfig.enabled true after env change"
    );
  } finally {
    if (originalEnabled === undefined) {
      delete process.env.OPENWISPR_REMOTE_ENABLED;
    } else {
      process.env.OPENWISPR_REMOTE_ENABLED = originalEnabled;
    }
    delete require.cache[modulePath];
  }
});
