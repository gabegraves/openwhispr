# Upstream PR Prep: Reduce Tap-To-Talk Start Latency via Warm Mic Stream Reuse

## Scope (tight)

Only include these files in the upstream PR:

- `src/helpers/audioManager.js`
- `src/helpers/microphoneSession.mjs`
- `src/hooks/useAudioRecording.js`
- `tests/microphoneSession.test.js`

No behavior changes to transcription model selection, processing pipeline, or paste flow.

## Problem

Tap-to-talk start latency is dominated by re-running microphone acquisition on every recording start (`getUserMedia`), even when mic preferences have not changed.

## Solution

1. Add `MicrophoneSession` to cache and reuse a live `MediaStream` when:
   - microphone preferences are unchanged
   - cached track is still live
2. Reacquire automatically when:
   - selected mic preference changes
   - cached track is no longer live
3. Add idle release timer (default 10s) to avoid holding the mic indefinitely.
4. Start idle release timer immediately on recording stop/cancel (not after processing) so long processing does not extend mic hold duration.
5. Pre-warm microphone on hook initialization only when microphone permission is already granted, so the first tap starts faster without triggering unexpected permission prompts.

## Senior Risk Review

### Primary risks

1. Privacy indicator / user expectation
   - Risk: mic remains active during warm window.
   - Mitigation: short idle timeout (10s), immediate scheduling at capture stop, explicit `cleanup()` release.

2. Device contention
   - Risk: other apps may fail to grab mic while cached stream is live.
   - Mitigation: bounded idle window; release on app cleanup; auto-reacquire if track dies.

3. Upstream streaming-mode interaction
   - Risk: OpenWhispr upstream has separate streaming capture path; accidental coupling could regress it.
   - Mitigation: keep this PR scoped to non-streaming tap path; do not alter streaming pipeline logic.

4. Constraint parity
   - Risk: upstream `getAudioConstraints()` includes no-processing constraints. Losing those could regress latency/quality.
   - Mitigation: preserve existing constraint behavior when integrating `MicrophoneSession` upstream.

### Residual risk

Low-to-medium. Behavior is deterministic and tested, but privacy/UX expectations should be called out in PR notes.

### Additional prewarm guardrail

- Permission gating is explicit: prewarm runs only when `navigator.permissions.query({ name: "microphone" })` reports `granted`.
- If permission state is `prompt`, `denied`, or unsupported, prewarm is skipped and behavior falls back to normal start path.

## Validation Run

Executed locally:

- `node --test tests/microphoneSession.test.js` -> pass
- `node --test tests/*.test.js` -> pass
- `npm run build:renderer` -> pass

## Ready-to-paste PR Title

`perf(audio): reduce first-tap cutoff with permission-safe mic prewarm + warm stream reuse`

## Ready-to-paste PR Body

```md
## Summary

This PR reduces tap-to-talk start latency by reusing a live microphone stream between recordings instead of reacquiring the mic on every start.

## What changed

- Added `MicrophoneSession` to manage warm stream lifecycle.
- Reuse stream when mic preference is unchanged and track is live.
- Reacquire stream when preference changes or track is dead.
- Added idle release timeout (10s) and explicit cleanup release.
- Schedule idle release immediately on recording stop/cancel.
- Added permission-safe microphone prewarm on hook init (prewarm only when mic permission is already granted).
- Added unit tests for reuse/reacquire/release behaviors.

## Why

`getUserMedia` on every recording start is a significant source of startup lag. Reusing a warm stream improves responsiveness for repeated tap-to-talk interactions.
Also, prewarming when permission is already granted reduces first-press utterance clipping risk.

## Safety / behavior notes

- Microphone can remain active during the short warm window (10s) to improve responsiveness.
- Release is bounded and also happens on cleanup.
- Prewarm does not force permission prompts; it is skipped unless permission is already granted.
- No changes to transcription routing, model loading, or paste timing.

## Validation

- `node --test tests/microphoneSession.test.js`
- `node --test tests/*.test.js`
- `npm run build:renderer`
```

## Suggested Reviewer Notes

Ask maintainers to verify on:

- Windows tap-to-talk repeated short dictations
- macOS tap-to-talk repeated short dictations
- Linux tap-to-talk repeated short dictations
- Interaction with any existing streaming-mode warmup logic (if enabled)
