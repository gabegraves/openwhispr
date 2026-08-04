const test = require("node:test");
const assert = require("node:assert/strict");

const {
  WindowFocusService,
} = require("../src/services/WindowFocusService");

test("does not route remotely when a non-AnyDesk app title mentions AnyDesk", () => {
  const service = new WindowFocusService();

  assert.equal(
    service.isTargetWindow({
      processName: "comet",
      windowTitle: "What features does AnyDesk have over Rust Desk? - Comet",
    }),
    false
  );
});

test("routes remotely when the foreground process is AnyDesk", () => {
  const service = new WindowFocusService();

  assert.equal(
    service.isTargetWindow({
      processName: "AnyDesk",
      windowTitle: "948 919 475 - AnyDesk",
    }),
    true
  );
});
