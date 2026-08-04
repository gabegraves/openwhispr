const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const moduleUrl = `${pathToFileURL(
  path.resolve(__dirname, "../src/helpers/microphoneSession.mjs")
).href}?t=${Date.now()}`;

function createTrack(initialState = "live") {
  return {
    readyState: initialState,
    stopCalls: 0,
    stop() {
      this.stopCalls += 1;
      this.readyState = "ended";
    },
  };
}

function createStream(track, id) {
  return {
    id,
    getAudioTracks() {
      return [track];
    },
    getTracks() {
      return [track];
    },
  };
}

test("reuses a live stream when microphone preferences are unchanged", async () => {
  const { default: MicrophoneSession } = await import(moduleUrl);

  const track = createTrack();
  const stream = createStream(track, "stream-1");
  let enumerateCalls = 0;
  let getUserMediaCalls = 0;

  const mediaDevices = {
    async enumerateDevices() {
      enumerateCalls += 1;
      return [
        { kind: "audioinput", deviceId: "built-in-1", label: "Built-in Microphone" },
      ];
    },
    async getUserMedia(constraints) {
      getUserMediaCalls += 1;
      assert.deepEqual(constraints, { audio: { deviceId: { exact: "built-in-1" } } });
      return stream;
    },
  };

  const session = new MicrophoneSession({
    mediaDevices,
    isBuiltInMicrophone: (label) => /built-in/i.test(label),
  });

  const first = await session.getStream({ preferBuiltIn: true, selectedDeviceId: "" });
  const second = await session.getStream({ preferBuiltIn: true, selectedDeviceId: "" });

  assert.equal(first, stream);
  assert.equal(second, stream);
  assert.equal(enumerateCalls, 1);
  assert.equal(getUserMediaCalls, 1);
});

test("reacquires stream and closes old tracks when preferences change", async () => {
  const { default: MicrophoneSession } = await import(moduleUrl);

  const firstTrack = createTrack();
  const secondTrack = createTrack();
  const firstStream = createStream(firstTrack, "stream-1");
  const secondStream = createStream(secondTrack, "stream-2");

  let getUserMediaCalls = 0;
  const mediaDevices = {
    async enumerateDevices() {
      return [];
    },
    async getUserMedia(constraints) {
      getUserMediaCalls += 1;
      if (getUserMediaCalls === 1) {
        assert.deepEqual(constraints, { audio: true });
        return firstStream;
      }
      assert.deepEqual(constraints, { audio: { deviceId: { exact: "usb-mic" } } });
      return secondStream;
    },
  };

  const session = new MicrophoneSession({
    mediaDevices,
    isBuiltInMicrophone: () => false,
  });

  const first = await session.getStream({ preferBuiltIn: false, selectedDeviceId: "" });
  const second = await session.getStream({ preferBuiltIn: false, selectedDeviceId: "usb-mic" });

  assert.equal(first, firstStream);
  assert.equal(second, secondStream);
  assert.equal(firstTrack.stopCalls, 1);
  assert.equal(secondTrack.stopCalls, 0);
  assert.equal(getUserMediaCalls, 2);
});

test("reacquires stream when cached track is no longer live", async () => {
  const { default: MicrophoneSession } = await import(moduleUrl);

  const firstTrack = createTrack("ended");
  const secondTrack = createTrack();
  const firstStream = createStream(firstTrack, "stream-ended");
  const secondStream = createStream(secondTrack, "stream-live");

  let getUserMediaCalls = 0;
  const mediaDevices = {
    async enumerateDevices() {
      return [];
    },
    async getUserMedia() {
      getUserMediaCalls += 1;
      return getUserMediaCalls === 1 ? firstStream : secondStream;
    },
  };

  const session = new MicrophoneSession({
    mediaDevices,
    isBuiltInMicrophone: () => false,
  });

  await session.getStream({ preferBuiltIn: false, selectedDeviceId: "" });
  const second = await session.getStream({ preferBuiltIn: false, selectedDeviceId: "" });

  assert.equal(second, secondStream);
  assert.equal(getUserMediaCalls, 2);
});

test("release stops active stream tracks", async () => {
  const { default: MicrophoneSession } = await import(moduleUrl);

  const track = createTrack();
  const stream = createStream(track, "stream-1");

  const mediaDevices = {
    async enumerateDevices() {
      return [];
    },
    async getUserMedia() {
      return stream;
    },
  };

  const session = new MicrophoneSession({
    mediaDevices,
    isBuiltInMicrophone: () => false,
  });

  await session.getStream({ preferBuiltIn: false, selectedDeviceId: "" });
  session.release();

  assert.equal(track.stopCalls, 1);
});

test("scheduleRelease closes an idle stream after timeout", async () => {
  const { default: MicrophoneSession } = await import(moduleUrl);

  const track = createTrack();
  const stream = createStream(track, "stream-1");

  const mediaDevices = {
    async enumerateDevices() {
      return [];
    },
    async getUserMedia() {
      return stream;
    },
  };

  const session = new MicrophoneSession({
    mediaDevices,
    isBuiltInMicrophone: () => false,
    idleReleaseMs: 10,
  });

  await session.getStream({ preferBuiltIn: false, selectedDeviceId: "" });
  session.scheduleRelease();

  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(track.stopCalls, 1);
});

test("requesting stream again cancels pending idle release", async () => {
  const { default: MicrophoneSession } = await import(moduleUrl);

  const track = createTrack();
  const stream = createStream(track, "stream-1");

  const mediaDevices = {
    async enumerateDevices() {
      return [];
    },
    async getUserMedia() {
      return stream;
    },
  };

  const session = new MicrophoneSession({
    mediaDevices,
    isBuiltInMicrophone: () => false,
    idleReleaseMs: 40,
  });

  await session.getStream({ preferBuiltIn: false, selectedDeviceId: "" });
  session.scheduleRelease();

  await new Promise((resolve) => setTimeout(resolve, 10));
  await session.getStream({ preferBuiltIn: false, selectedDeviceId: "" });

  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(track.stopCalls, 0);

  session.release();
});

test("prewarm acquires microphone stream and schedules timed release", async () => {
  const { default: MicrophoneSession } = await import(moduleUrl);

  const track = createTrack();
  const stream = createStream(track, "stream-1");
  let getUserMediaCalls = 0;

  const mediaDevices = {
    async enumerateDevices() {
      return [];
    },
    async getUserMedia() {
      getUserMediaCalls += 1;
      return stream;
    },
  };

  const session = new MicrophoneSession({
    mediaDevices,
    isBuiltInMicrophone: () => false,
    idleReleaseMs: 15,
  });

  const warmedStream = await session.prewarm({ preferBuiltIn: false, selectedDeviceId: "" });
  assert.equal(warmedStream, stream);
  assert.equal(getUserMediaCalls, 1);

  await new Promise((resolve) => setTimeout(resolve, 35));
  assert.equal(track.stopCalls, 1);
});

test("preferBuiltIn mode chooses webcam microphone before razer and generic microphones", async () => {
  const { default: MicrophoneSession } = await import(moduleUrl);

  const track = createTrack();
  const stream = createStream(track, "webcam-stream");
  const requestedConstraints = [];

  const mediaDevices = {
    async enumerateDevices() {
      return [
        { kind: "audioinput", deviceId: "generic-mic", label: "Microphone Array" },
        {
          kind: "audioinput",
          deviceId: "razer-mic",
          label: "Microphone (Razer BlackShark V2 HS USB)",
        },
        {
          kind: "audioinput",
          deviceId: "webcam-mic",
          label: "Microphone (NexiGo N60 FHD Webcam Audio)",
        },
      ];
    },
    async getUserMedia(constraints) {
      requestedConstraints.push(constraints);
      return stream;
    },
  };

  const session = new MicrophoneSession({
    mediaDevices,
    isBuiltInMicrophone: (label) => /array/i.test(label),
  });

  const result = await session.getStream({ preferBuiltIn: true, selectedDeviceId: "" });

  assert.equal(result, stream);
  assert.deepEqual(requestedConstraints, [
    { audio: { deviceId: { exact: "webcam-mic" } } },
  ]);
});

test("preferBuiltIn mode falls back to razer microphone when webcam cannot start", async () => {
  const { default: MicrophoneSession } = await import(moduleUrl);

  const track = createTrack();
  const stream = createStream(track, "razer-stream");
  const requestedConstraints = [];

  const mediaDevices = {
    async enumerateDevices() {
      return [
        {
          kind: "audioinput",
          deviceId: "webcam-mic",
          label: "Microphone (NexiGo N60 FHD Webcam Audio)",
        },
        {
          kind: "audioinput",
          deviceId: "razer-mic",
          label: "Microphone (Razer BlackShark V2 HS USB)",
        },
      ];
    },
    async getUserMedia(constraints) {
      requestedConstraints.push(constraints);
      if (constraints.audio.deviceId.exact === "webcam-mic") {
        const error = new Error("Could not start webcam microphone");
        error.name = "NotReadableError";
        throw error;
      }
      return stream;
    },
  };

  const session = new MicrophoneSession({
    mediaDevices,
    isBuiltInMicrophone: () => false,
  });

  const result = await session.getStream({ preferBuiltIn: true, selectedDeviceId: "" });

  assert.equal(result, stream);
  assert.deepEqual(requestedConstraints, [
    { audio: { deviceId: { exact: "webcam-mic" } } },
    { audio: { deviceId: { exact: "razer-mic" } } },
  ]);
});
