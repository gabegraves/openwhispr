/**
 * LinuxPasteService - Paste text to remote Linux machine via SSH
 *
 * Uses ssh2 to connect to a Linux machine, set the X11 clipboard via xclip,
 * and simulate Ctrl+V via xdotool.
 */

const { Client } = require("ssh2");
const os = require("os");
const path = require("path");
const debugLogger = require("../helpers/debugLogger");
const { remoteConfig, getSshPrivateKey } = require("../config/remoteConfig");
const { ensureKnownHost, verifyHostKeyBuffer } = require("./sshKnownHosts");

class LinuxPasteService {
  constructor() {
    this.client = null;
    this.isConnected = false;
    this.connectionPromise = null;
    this.lastError = null;
    this.reconnectAttempts = 0;
    this.maxReconnectAttempts = 3;
  }

  /**
   * Get SSH connection configuration
   */
  getConnectionConfig() {
    const privateKey = getSshPrivateKey();
    if (!privateKey) {
      throw new Error(`SSH private key not found: ${remoteConfig.ssh.privateKeyPath}`);
    }

    const knownHostsPath =
      process.env.OPENWISPR_REMOTE_KNOWN_HOSTS ||
      path.join(os.homedir(), ".ssh", "known_hosts");
    ensureKnownHost({
      knownHostsPath,
      host: remoteConfig.ssh.host,
      port: remoteConfig.ssh.port,
    });

    return {
      host: remoteConfig.ssh.host,
      port: remoteConfig.ssh.port,
      username: remoteConfig.ssh.username,
      privateKey: privateKey,
      knownHostsPath,
      hostVerifier: (hostKeyBuffer) =>
        verifyHostKeyBuffer(
          knownHostsPath,
          remoteConfig.ssh.host,
          remoteConfig.ssh.port,
          hostKeyBuffer
        ),
      readyTimeout: remoteConfig.ssh.connectionTimeout,
      keepaliveInterval: remoteConfig.ssh.keepAliveInterval,
      keepaliveCountMax: 3,
    };
  }

  /**
   * Connect to the remote Linux machine
   * @returns {Promise<void>}
   */
  async connect() {
    if (this.isConnected && this.client) {
      return;
    }

    // If already connecting, wait for that to complete
    if (this.connectionPromise) {
      return this.connectionPromise;
    }

    this.connectionPromise = new Promise((resolve, reject) => {
      try {
        const config = this.getConnectionConfig();
        if (remoteConfig.debug) {
          const meta = {
            host: config.host,
            port: config.port,
            username: config.username,
            readyTimeout: config.readyTimeout,
            keepaliveInterval: config.keepaliveInterval,
            keyPath: remoteConfig.ssh.privateKeyPath,
            knownHostsPath: config.knownHostsPath,
            keyLoaded: !!config.privateKey,
            keyLength: config.privateKey ? config.privateKey.length : 0,
          };
          console.log("[LinuxPasteService] Starting SSH connection", meta);
          debugLogger.debug("[LinuxPasteService] Starting SSH connection", meta, "remote-paste");
        }
        this.client = new Client();

        const timeout = setTimeout(() => {
          this.client.end();
          reject(new Error("SSH connection timeout"));
        }, remoteConfig.ssh.connectionTimeout);

        this.client
          .on("ready", () => {
            clearTimeout(timeout);
            this.isConnected = true;
            this.reconnectAttempts = 0;
            this.lastError = null;
            if (remoteConfig.debug) {
              console.log(`[LinuxPasteService] Connected to ${config.host}`);
              debugLogger.debug(
                "[LinuxPasteService] Connected",
                { host: config.host },
                "remote-paste"
              );
            }
            resolve();
          })
          .on("error", (err) => {
            clearTimeout(timeout);
            this.isConnected = false;
            this.lastError = err;
            if (remoteConfig.debug) {
              console.error("[LinuxPasteService] SSH error:", err.message);
              debugLogger.warn(
                "[LinuxPasteService] SSH error",
                { message: err.message },
                "remote-paste"
              );
            }
            reject(err);
          })
          .on("close", () => {
            this.isConnected = false;
            if (remoteConfig.debug) {
              console.log("[LinuxPasteService] Connection closed");
              debugLogger.debug("[LinuxPasteService] Connection closed", undefined, "remote-paste");
            }
          })
          .on("end", () => {
            this.isConnected = false;
          })
          .connect(config);
      } catch (err) {
        this.lastError = err;
        reject(err);
      }
    }).finally(() => {
      this.connectionPromise = null;
    });

    return this.connectionPromise;
  }

  /**
   * Disconnect from the remote machine
   */
  disconnect() {
    if (this.client) {
      try {
        this.client.end();
      } catch {
        // Ignore errors during disconnect
      }
      this.client = null;
    }
    this.isConnected = false;
    this.connectionPromise = null;
  }

  /**
   * Execute a command on the remote machine
   * @param {string} command - Command to execute
   * @returns {Promise<{ stdout: string, stderr: string, code: number }>}
   */
  async exec(command, options = {}) {
    if (!this.isConnected) {
      await this.connect();
    }

    return new Promise((resolve, reject) => {
      if (remoteConfig.debug) {
        const label = options.label ? ` (${options.label})` : "";
        const commandForLog = options.redactedCommand || command;
        console.log(`[LinuxPasteService] Exec command${label}:`, commandForLog);
        debugLogger.debug(
          "[LinuxPasteService] Exec command",
          { label: options.label || null, command: commandForLog },
          "remote-paste"
        );
      }

      this.client.exec(command, (err, stream) => {
        if (err) {
          if (remoteConfig.debug) {
            console.error("[LinuxPasteService] Exec error:", err.message);
            debugLogger.warn(
              "[LinuxPasteService] Exec error",
              { message: err.message, label: options.label || null },
              "remote-paste"
            );
          }
          reject(err);
          return;
        }

        let stdout = "";
        let stderr = "";

        stream
          .on("close", (code) => {
            if (remoteConfig.debug) {
              const stdoutTrimmed = stdout.trim();
              const stderrTrimmed = stderr.trim();
              const meta = {
                code: code || 0,
                stdoutLength: stdout.length,
                stderrLength: stderr.length,
                stdoutPreview: stdoutTrimmed.slice(0, 200),
                stderrPreview: stderrTrimmed.slice(0, 200),
                label: options.label || null,
              };
              console.log("[LinuxPasteService] Exec result", meta);
              debugLogger.debug("[LinuxPasteService] Exec result", meta, "remote-paste");
            }
            resolve({ stdout, stderr, code: code || 0 });
          })
          .on("data", (data) => {
            stdout += data.toString();
          })
          .stderr.on("data", (data) => {
            stderr += data.toString();
          });
      });
    });
  }

  /**
   * Escape text for safe use in shell commands
   * Uses single quotes with proper escaping for single quotes within the text
   * @param {string} text - Text to escape
   * @returns {string} Shell-safe escaped text
   */
  escapeShellArg(text) {
    // Replace single quotes with '\'' (end quote, escaped quote, start quote)
    // This is the safest way to handle arbitrary text in bash
    return "'" + text.replace(/'/g, "'\\''") + "'";
  }

  /**
   * Detect if the currently focused window on remote Linux is a terminal
   * @returns {Promise<boolean>}
   */
  async isTerminalFocused() {
    try {
      const display = remoteConfig.paste.display;
      const xauth = process.env.OPENWISPR_REMOTE_XAUTHORITY || "/run/user/1000/gdm/Xauthority";

      // Get the window class of the focused window
      const command = `export DISPLAY=${display} XAUTHORITY=${xauth} && xdotool getactivewindow getwindowclassname 2>&1`;
      const result = await this.exec(command, { label: "terminal-detect" });

      // Always log for debugging
      const meta = {
        display,
        xauth,
        exitCode: result.code,
        stdout: result.stdout.trim(),
        stderr: result.stderr.trim(),
      };
      console.log("[LinuxPasteService] Terminal detection result:", meta);
      debugLogger.debug("[LinuxPasteService] Terminal detection result", meta, "remote-paste");

      if (result.code !== 0 || !result.stdout.trim()) {
        console.log("[LinuxPasteService] Terminal detection failed, defaulting to false");
        debugLogger.warn("[LinuxPasteService] Terminal detection failed", meta, "remote-paste");
        return false;
      }

      const windowClass = result.stdout.trim().toLowerCase();

      // Common terminal emulator class names
      const terminalClasses = [
        "konsole", "gnome-terminal", "terminal", "kitty", "alacritty",
        "terminator", "xterm", "urxvt", "rxvt", "tilix", "terminology",
        "wezterm", "foot", "st", "yakuake", "guake", "tilda",
      ];

      const isTerminal = terminalClasses.some(term => windowClass.includes(term));

      console.log(`[LinuxPasteService] Window class: "${windowClass}", isTerminal: ${isTerminal}`);
      debugLogger.debug("[LinuxPasteService] Window class detection", { windowClass, isTerminal }, "remote-paste");

      return isTerminal;
    } catch (error) {
      console.error("[LinuxPasteService] Terminal detection error:", error.message);
      debugLogger.warn(
        "[LinuxPasteService] Terminal detection error",
        { message: error.message },
        "remote-paste"
      );
      return false;
    }
  }

  /**
   * Paste text to the remote Linux machine
   * Sets the X11 clipboard via xclip and simulates Ctrl+V via xdotool
   * @param {string} text - Text to paste
   * @returns {Promise<{ success: boolean, error?: string }>}
   */
  async pasteToLinux(text) {
    if (!text) {
      return { success: false, error: "No text provided" };
    }

    const startTime = Date.now();

    try {
      // Ensure we're connected
      if (!this.isConnected) {
        await this.connect();
      }

      const display = remoteConfig.paste.display;
      const escaped = this.escapeShellArg(text);
      const clearMods = remoteConfig.paste.clearModifiers ? "--clearmodifiers " : "";

      // Always use Ctrl+Shift+V - works in both terminals AND most GUI apps
      // Terminal detection was causing 6+ second delays due to xdotool hanging
      const pasteKeys = "ctrl+shift+v";

      if (remoteConfig.debug) {
        console.log(`[LinuxPasteService] Using paste keys: ${pasteKeys}`);
        debugLogger.debug("[LinuxPasteService] Paste keys", { pasteKeys }, "remote-paste");
      }

      // Build the command using xdotool type for direct text input
      // This is more reliable than clipboard+paste via SSH because:
      // 1. No clipboard timing/forking issues with xclip over SSH
      // 2. Works in all applications including terminals
      // Note: xdotool type can be slow for long text, but is reliable
      const xauth = process.env.OPENWISPR_REMOTE_XAUTHORITY || "/run/user/1000/gdm/Xauthority";
      const command = `export DISPLAY=${display} XAUTHORITY=${xauth} && ` +
        `xdotool type --clearmodifiers -- ${escaped}`;

      if (remoteConfig.debug) {
        console.log("[LinuxPasteService] Executing paste command");
        debugLogger.debug("[LinuxPasteService] Executing paste command", undefined, "remote-paste");
      }

      const redactedCommand = command.replace(
        escaped,
        `'[TEXT:${text.length}]'`
      );

      if (remoteConfig.debug) {
        console.log("[LinuxPasteService] Paste command (redacted):", redactedCommand);
        const meta = {
          display,
          xauth,
          prePasteDelayMs: remoteConfig.paste.prePasteDelay,
          clearModifiers: remoteConfig.paste.clearModifiers,
          pasteKeys,
          textLength: text.length,
        };
        console.log("[LinuxPasteService] Paste context", meta);
        debugLogger.debug(
          "[LinuxPasteService] Paste command (redacted)",
          { command: redactedCommand },
          "remote-paste"
        );
        debugLogger.debug("[LinuxPasteService] Paste context", meta, "remote-paste");
      }

      const result = await this.exec(command, {
        label: "paste",
        redactedCommand,
      });

      const elapsed = Date.now() - startTime;

      if (result.code !== 0) {
        const error = result.stderr.trim() || `Command exited with code ${result.code}`;
        console.error("[LinuxPasteService] Paste failed:", error);
        debugLogger.warn("[LinuxPasteService] Paste failed", { error }, "remote-paste");
        return { success: false, error, elapsed };
      }

      if (remoteConfig.debug) {
        console.log(`[LinuxPasteService] Paste successful in ${elapsed}ms`);
        debugLogger.debug(
          "[LinuxPasteService] Paste successful",
          { elapsedMs: elapsed },
          "remote-paste"
        );
      }

      return { success: true, elapsed };
    } catch (error) {
      const elapsed = Date.now() - startTime;
      console.error("[LinuxPasteService] Paste error:", error.message);
      debugLogger.warn(
        "[LinuxPasteService] Paste error",
        { message: error.message, elapsedMs: elapsed },
        "remote-paste"
      );

      // Try to reconnect on connection errors
      if (this.reconnectAttempts < this.maxReconnectAttempts) {
        this.reconnectAttempts++;
        this.disconnect();
        console.log(`[LinuxPasteService] Attempting reconnect (${this.reconnectAttempts}/${this.maxReconnectAttempts})`);
        debugLogger.warn(
          "[LinuxPasteService] Attempting reconnect",
          { attempt: this.reconnectAttempts, max: this.maxReconnectAttempts },
          "remote-paste"
        );
        try {
          await this.connect();
          return this.pasteToLinux(text);
        } catch (reconnectError) {
          return { success: false, error: reconnectError.message, elapsed };
        }
      }

      return { success: false, error: error.message, elapsed };
    }
  }

  /**
   * Type text directly using xdotool (fallback method)
   * Slower but more reliable for some applications
   * @param {string} text - Text to type
   * @returns {Promise<{ success: boolean, error?: string }>}
   */
  async typeToLinux(text) {
    if (!text) {
      return { success: false, error: "No text provided" };
    }

    const startTime = Date.now();

    try {
      if (!this.isConnected) {
        await this.connect();
      }

      const display = remoteConfig.paste.display;
      const escaped = this.escapeShellArg(text);
      const clearMods = remoteConfig.paste.clearModifiers ? "--clearmodifiers " : "";

      // Use xdotool type to directly type the text
      const xauth = process.env.OPENWISPR_REMOTE_XAUTHORITY || "/run/user/1000/gdm/Xauthority";
      const command = `export DISPLAY=${display} XAUTHORITY=${xauth} && xdotool type ${clearMods}-- ${escaped}`;

      if (remoteConfig.debug) {
        console.log("[LinuxPasteService] Executing type command");
        debugLogger.debug("[LinuxPasteService] Executing type command", undefined, "remote-paste");
      }

      const redactedCommand = command.replace(
        escaped,
        `'[TEXT:${text.length}]'`
      );

      if (remoteConfig.debug) {
        console.log("[LinuxPasteService] Type command (redacted):", redactedCommand);
        const meta = {
          display,
          xauth,
          clearModifiers: remoteConfig.paste.clearModifiers,
          textLength: text.length,
        };
        console.log("[LinuxPasteService] Type context", meta);
        debugLogger.debug(
          "[LinuxPasteService] Type command (redacted)",
          { command: redactedCommand },
          "remote-paste"
        );
        debugLogger.debug("[LinuxPasteService] Type context", meta, "remote-paste");
      }

      const result = await this.exec(command, {
        label: "type",
        redactedCommand,
      });
      const elapsed = Date.now() - startTime;

      if (result.code !== 0) {
        const error = result.stderr.trim() || `Command exited with code ${result.code}`;
        console.error(`[LinuxPasteService] Type failed in ${elapsed}ms:`, error);
        debugLogger.warn(
          "[LinuxPasteService] Type failed",
          { error, elapsedMs: elapsed },
          "remote-paste"
        );
        return { success: false, error, elapsed };
      }

      if (remoteConfig.debug) {
        console.log(`[LinuxPasteService] Type successful in ${elapsed}ms`);
        debugLogger.debug(
          "[LinuxPasteService] Type successful",
          { elapsedMs: elapsed },
          "remote-paste"
        );
      }

      return { success: true, elapsed };
    } catch (error) {
      const elapsed = Date.now() - startTime;
      console.error("[LinuxPasteService] Type error:", error.message);
      debugLogger.warn(
        "[LinuxPasteService] Type error",
        { message: error.message, elapsedMs: elapsed },
        "remote-paste"
      );
      return { success: false, error: error.message, elapsed };
    }
  }

  /**
   * Test the connection and verify required tools are installed
   * @returns {Promise<{ connected: boolean, tools: { xclip: boolean, xdotool: boolean }, error?: string }>}
   */
  async testConnection() {
    try {
      await this.connect();

      // Check for required tools
      const xclipResult = await this.exec("which xclip", { label: "which-xclip" });
      const xdotoolResult = await this.exec("which xdotool", { label: "which-xdotool" });

      const tools = {
        xclip: xclipResult.code === 0,
        xdotool: xdotoolResult.code === 0,
      };

      const missingTools = [];
      if (!tools.xclip) missingTools.push("xclip");
      if (!tools.xdotool) missingTools.push("xdotool");

      if (missingTools.length > 0) {
        return {
          connected: true,
          tools,
          error: `Missing required tools: ${missingTools.join(", ")}. Install with: sudo apt install ${missingTools.join(" ")}`,
        };
      }

      return { connected: true, tools };
    } catch (error) {
      return {
        connected: false,
        tools: { xclip: false, xdotool: false },
        error: error.message,
      };
    }
  }

  /**
   * Get the current connection status
   */
  getStatus() {
    return {
      connected: this.isConnected,
      host: remoteConfig.ssh.host,
      user: remoteConfig.ssh.username,
      lastError: this.lastError?.message || null,
    };
  }
}

// Singleton instance
let instance = null;

/**
 * Get the LinuxPasteService singleton instance
 * @returns {LinuxPasteService}
 */
function getLinuxPasteService() {
  if (!instance) {
    instance = new LinuxPasteService();
  }
  return instance;
}

module.exports = {
  LinuxPasteService,
  getLinuxPasteService,
};
