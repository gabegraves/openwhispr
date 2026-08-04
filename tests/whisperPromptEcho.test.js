const test = require("node:test");
const assert = require("node:assert/strict");
const WhisperManager = require("../src/helpers/whisper");

test("treats dictionary prompt echo as no-audio result", () => {
  const manager = new WhisperManager();
  const prompt = "Codex, claude code, openclaw, clawdbot";

  const result = manager.parseWhisperResult({ text: "Codex, claude code, openclaw, clawdbot" }, prompt);

  assert.equal(result.success, false);
  assert.equal(result.message, "No audio detected");
});

test("keeps real transcription text even when dictionary prompt is provided", () => {
  const manager = new WhisperManager();
  const prompt = "Codex, claude code, openclaw, clawdbot";

  const result = manager.parseWhisperResult({ text: "testing testing one two three" }, prompt);

  assert.equal(result.success, true);
  assert.equal(result.text, "testing testing one two three");
});
