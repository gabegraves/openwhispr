class MicrophoneSession {
  constructor({
    mediaDevices,
    isBuiltInMicrophone = () => false,
    logger = null,
    idleReleaseMs = 10000,
  } = {}) {
    this.mediaDevices = mediaDevices;
    this.isBuiltInMicrophone = isBuiltInMicrophone;
    this.logger = logger;
    this.idleReleaseMs = idleReleaseMs;
    this.stream = null;
    this.preferenceKey = "";
    this.releaseTimer = null;
  }

  getPreferenceKey({ preferBuiltIn, selectedDeviceId }) {
    const mode = preferBuiltIn ? "builtin" : "selected";
    const device = selectedDeviceId?.trim() || "default";
    return `${mode}:${device}`;
  }

  hasLiveAudioTrack(stream) {
    if (!stream || typeof stream.getAudioTracks !== "function") return false;
    const [audioTrack] = stream.getAudioTracks();
    return Boolean(audioTrack && audioTrack.readyState === "live");
  }

  getPreferredDeviceRank(device) {
    const label = String(device?.label || "").toLowerCase();

    if (
      label.includes("webcam") ||
      label.includes("camera") ||
      label.includes("insta360") ||
      label.includes("nexigo")
    ) {
      return 0;
    }

    if (label.includes("razer")) {
      return 1;
    }

    if (this.isBuiltInMicrophone(device?.label || "")) {
      return 2;
    }

    return Number.POSITIVE_INFINITY;
  }

  getPreferredAudioInputs(audioInputs) {
    return audioInputs
      .map((device, index) => ({
        device,
        index,
        rank: this.getPreferredDeviceRank(device),
      }))
      .filter(({ device, rank }) => Number.isFinite(rank) && device?.deviceId)
      .sort((a, b) => a.rank - b.rank || a.index - b.index)
      .map(({ device }) => device);
  }

  async getConstraintCandidates({ preferBuiltIn, selectedDeviceId }) {
    if (preferBuiltIn && typeof this.mediaDevices?.enumerateDevices === "function") {
      try {
        const devices = await this.mediaDevices.enumerateDevices();
        const audioInputs = devices.filter((device) => device.kind === "audioinput");
        const preferredInputs = this.getPreferredAudioInputs(audioInputs);

        if (preferredInputs.length > 0) {
          return [
            ...preferredInputs.map((device) => {
              this.logger?.debug?.(
                "Using preferred microphone candidate",
                { deviceId: device.deviceId, label: device.label },
                "audio"
              );
              return { audio: { deviceId: { exact: device.deviceId } } };
            }),
            { audio: true },
          ];
        }
      } catch (error) {
        this.logger?.debug?.(
          "Failed to enumerate devices for preferred mic detection",
          { error: error.message },
          "audio"
        );
      }
    }

    if (!preferBuiltIn && selectedDeviceId?.trim()) {
      this.logger?.debug?.("Using selected microphone", { deviceId: selectedDeviceId }, "audio");
      return [{ audio: { deviceId: { exact: selectedDeviceId } } }];
    }

    this.logger?.debug?.("Using default microphone", {}, "audio");
    return [{ audio: true }];
  }

  async getStream({ preferBuiltIn = true, selectedDeviceId = "" } = {}) {
    if (!this.mediaDevices || typeof this.mediaDevices.getUserMedia !== "function") {
      throw new Error("Microphone access is unavailable in this environment.");
    }

    const preferenceKey = this.getPreferenceKey({ preferBuiltIn, selectedDeviceId });
    this.clearReleaseTimer();

    if (
      this.stream &&
      this.preferenceKey === preferenceKey &&
      this.hasLiveAudioTrack(this.stream)
    ) {
      return this.stream;
    }

    this.release();

    const candidates = await this.getConstraintCandidates({ preferBuiltIn, selectedDeviceId });
    let lastError = null;

    for (const constraints of candidates) {
      try {
        this.stream = await this.mediaDevices.getUserMedia(constraints);
        break;
      } catch (error) {
        lastError = error;
        this.logger?.debug?.(
          "Microphone candidate failed",
          {
            error: error.message,
            name: error.name,
            hasFallback: candidates.indexOf(constraints) < candidates.length - 1,
          },
          "audio"
        );
      }
    }

    if (!this.stream) {
      throw lastError || new Error("Failed to access microphone.");
    }

    this.preferenceKey = preferenceKey;
    return this.stream;
  }

  async prewarm({ preferBuiltIn = true, selectedDeviceId = "" } = {}) {
    const stream = await this.getStream({ preferBuiltIn, selectedDeviceId });
    this.scheduleRelease();
    return stream;
  }

  clearReleaseTimer() {
    if (this.releaseTimer) {
      clearTimeout(this.releaseTimer);
      this.releaseTimer = null;
    }
  }

  scheduleRelease() {
    if (!Number.isFinite(this.idleReleaseMs) || this.idleReleaseMs <= 0) {
      return;
    }

    this.clearReleaseTimer();
    this.releaseTimer = setTimeout(() => {
      this.release();
    }, this.idleReleaseMs);
  }

  release() {
    this.clearReleaseTimer();

    if (this.stream && typeof this.stream.getTracks === "function") {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track shutdown errors.
        }
      }
    }

    this.stream = null;
    this.preferenceKey = "";
  }
}

export default MicrophoneSession;
