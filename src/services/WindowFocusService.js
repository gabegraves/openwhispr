/**
 * WindowFocusService - Detect focused window on Windows
 *
 * Uses PowerShell to detect if AnyDesk (or other target windows) are focused.
 * This determines whether to route transcribed text locally or to the remote Linux machine.
 */

const { exec, execSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const os = require("os");
const debugLogger = require("../helpers/debugLogger");
const { remoteConfig } = require("../config/remoteConfig");

class WindowFocusService {
  constructor() {
    this.lastFocusedWindow = null;
    this.isPolling = false;
    this.pollInterval = null;
    this.scriptPath = null;
    this.focusCallbacks = [];
    this.cachedResult = null;
    this.cacheTime = 0;
    this.cacheTTL = 50; // Cache for 50ms to avoid excessive PowerShell calls
  }

  /**
   * PowerShell script to get the foreground window information
   * Returns process name and window title
   */
  getPowerShellScript() {
    return `$code = 'using System; using System.Runtime.InteropServices; using System.Text; public class ForegroundWindow { [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr hWnd, out int processId); [DllImport("user32.dll", CharSet = CharSet.Auto)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count); }'
Add-Type -TypeDefinition $code -Language CSharp
$hwnd = [ForegroundWindow]::GetForegroundWindow()
$processId = 0
[ForegroundWindow]::GetWindowThreadProcessId($hwnd, [ref]$processId) | Out-Null
$title = New-Object System.Text.StringBuilder 256
[ForegroundWindow]::GetWindowText($hwnd, $title, 256) | Out-Null
$process = Get-Process -Id $processId -ErrorAction SilentlyContinue
@{ ProcessName = $process.ProcessName; WindowTitle = $title.ToString(); ProcessId = $processId } | ConvertTo-Json -Compress`;
  }

  /**
   * Ensure the PowerShell script file exists and return its path
   */
  ensureScriptFile() {
    if (this.scriptPath && fs.existsSync(this.scriptPath)) {
      if (remoteConfig.debug) {
        console.log("[WindowFocusService] Using existing script:", this.scriptPath);
        debugLogger.debug(
          "[WindowFocusService] Using existing script",
          { scriptPath: this.scriptPath },
          "remote-paste"
        );
      }
      return this.scriptPath;
    }

    const tempDir = os.tmpdir();
    this.scriptPath = path.join(tempDir, "openwhispr-focus-detect.ps1");

    try {
      fs.writeFileSync(this.scriptPath, this.getPowerShellScript(), "utf8");
      if (remoteConfig.debug) {
        console.log("[WindowFocusService] Wrote focus script:", this.scriptPath);
        debugLogger.debug(
          "[WindowFocusService] Wrote focus script",
          { scriptPath: this.scriptPath },
          "remote-paste"
        );
      }
    } catch (error) {
      console.error("[WindowFocusService] Failed to write script file:", error.message);
      debugLogger.warn(
        "[WindowFocusService] Failed to write script file",
        { message: error.message },
        "remote-paste"
      );
      return null;
    }

    return this.scriptPath;
  }

  /**
   * Get the currently focused window info
   * @returns {Promise<{ processName: string, windowTitle: string, processId: number } | null>}
   */
  async getFocusedWindow() {
    if (process.platform !== "win32") {
      return null;
    }

    // Check cache
    const now = Date.now();
    if (this.cachedResult && now - this.cacheTime < this.cacheTTL) {
      if (remoteConfig.debug) {
        console.log("[WindowFocusService] Using cached focus result", {
          ageMs: now - this.cacheTime,
          cachedResult: this.cachedResult,
        });
        debugLogger.debug(
          "[WindowFocusService] Using cached focus result",
          {
            ageMs: now - this.cacheTime,
            cachedResult: this.cachedResult,
          },
          "remote-paste"
        );
      }
      return this.cachedResult;
    }

    return new Promise((resolve) => {
      const scriptPath = this.ensureScriptFile();
      if (!scriptPath) {
        resolve(null);
        return;
      }

      exec(
        `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${scriptPath}"`,
        { timeout: 2000, windowsHide: true },
        (error, stdout, stderr) => {
          if (error) {
            if (remoteConfig.debug) {
              console.error("[WindowFocusService] PowerShell error:", {
                message: error.message,
                stdout: stdout?.toString().trim(),
                stderr: stderr?.toString().trim(),
              });
              debugLogger.warn(
                "[WindowFocusService] PowerShell error",
                {
                  message: error.message,
                  stdout: stdout?.toString().trim(),
                  stderr: stderr?.toString().trim(),
                },
                "remote-paste"
              );
            }
            resolve(null);
            return;
          }

          try {
            const result = JSON.parse(stdout.trim());
            this.cachedResult = {
              processName: result.ProcessName || "",
              windowTitle: result.WindowTitle || "",
              processId: result.ProcessId || 0,
            };
            this.cacheTime = now;
            if (remoteConfig.debug) {
              console.log("[WindowFocusService] Focus result", this.cachedResult);
              debugLogger.debug(
                "[WindowFocusService] Focus result",
                this.cachedResult,
                "remote-paste"
              );
            }
            resolve(this.cachedResult);
          } catch (parseError) {
            if (remoteConfig.debug) {
              console.error("[WindowFocusService] Parse error:", {
                message: parseError.message,
                stdout: stdout?.toString().trim(),
              });
              debugLogger.warn(
                "[WindowFocusService] Parse error",
                {
                  message: parseError.message,
                  stdout: stdout?.toString().trim(),
                },
                "remote-paste"
              );
            }
            resolve(null);
          }
        }
      );
    });
  }

  /**
   * Synchronous version for quick checks (uses cached result or blocks)
   * @returns {{ processName: string, windowTitle: string, processId: number } | null}
   */
  getFocusedWindowSync() {
    if (process.platform !== "win32") {
      return null;
    }

    // Return cache if recent
    const now = Date.now();
    if (this.cachedResult && now - this.cacheTime < this.cacheTTL) {
      if (remoteConfig.debug) {
        console.log("[WindowFocusService] Using cached focus result (sync)", {
          ageMs: now - this.cacheTime,
          cachedResult: this.cachedResult,
        });
        debugLogger.debug(
          "[WindowFocusService] Using cached focus result (sync)",
          {
            ageMs: now - this.cacheTime,
            cachedResult: this.cachedResult,
          },
          "remote-paste"
        );
      }
      return this.cachedResult;
    }

    try {
      const scriptPath = this.ensureScriptFile();
      if (!scriptPath) {
        return null;
      }
      const stdout = execSync(
        `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${scriptPath}"`,
        { timeout: 2000, windowsHide: true, encoding: "utf8" }
      );

      const result = JSON.parse(stdout.trim());
      this.cachedResult = {
        processName: result.ProcessName || "",
        windowTitle: result.WindowTitle || "",
        processId: result.ProcessId || 0,
      };
      this.cacheTime = now;
      if (remoteConfig.debug) {
        console.log("[WindowFocusService] Focus result (sync)", this.cachedResult);
        debugLogger.debug(
          "[WindowFocusService] Focus result (sync)",
          this.cachedResult,
          "remote-paste"
        );
      }
      return this.cachedResult;
    } catch (error) {
      if (remoteConfig.debug) {
        console.error("[WindowFocusService] Sync error:", error.message);
        debugLogger.warn(
          "[WindowFocusService] Sync error",
          { message: error.message },
          "remote-paste"
        );
      }
      return null;
    }
  }

  /**
   * Check if AnyDesk is currently the focused window
   * @returns {Promise<boolean>}
   */
  async isAnyDeskFocused() {
    const windowInfo = await this.getFocusedWindow();
    const isTarget = this.isTargetWindow(windowInfo);
    if (remoteConfig.debug) {
      console.log("[WindowFocusService] AnyDesk focus check", {
        windowInfo,
        isTarget,
        targetProcesses: remoteConfig.detection.targetProcesses,
        targetTitles: remoteConfig.detection.targetTitles,
      });
      debugLogger.debug(
        "[WindowFocusService] AnyDesk focus check",
        {
          windowInfo,
          isTarget,
          targetProcesses: remoteConfig.detection.targetProcesses,
          targetTitles: remoteConfig.detection.targetTitles,
        },
        "remote-paste"
      );
    }
    return isTarget;
  }

  /**
   * Synchronous check if AnyDesk is focused
   * @returns {boolean}
   */
  isAnyDeskFocusedSync() {
    const windowInfo = this.getFocusedWindowSync();
    const isTarget = this.isTargetWindow(windowInfo);
    if (remoteConfig.debug) {
      console.log("[WindowFocusService] AnyDesk focus check (sync)", {
        windowInfo,
        isTarget,
        targetProcesses: remoteConfig.detection.targetProcesses,
        targetTitles: remoteConfig.detection.targetTitles,
      });
      debugLogger.debug(
        "[WindowFocusService] AnyDesk focus check (sync)",
        {
          windowInfo,
          isTarget,
          targetProcesses: remoteConfig.detection.targetProcesses,
          targetTitles: remoteConfig.detection.targetTitles,
        },
        "remote-paste"
      );
    }
    return isTarget;
  }

  /**
   * Check if the given window info matches our target (AnyDesk)
   * @param {{ processName: string, windowTitle: string } | null} windowInfo
   * @returns {boolean}
   */
  isTargetWindow(windowInfo) {
    if (!windowInfo) {
      return false;
    }

    const { processName } = windowInfo;
    const { targetProcesses } = remoteConfig.detection;
    const normalizeProcessName = (name) =>
      String(name || "")
        .trim()
        .toLowerCase()
        .replace(/\.exe$/, "");
    const foregroundProcess = normalizeProcessName(processName);

    return targetProcesses.some(
      (target) => normalizeProcessName(target) === foregroundProcess
    );
  }

  /**
   * Start polling for focus changes
   * @param {(isFocused: boolean, windowInfo: object) => void} callback
   */
  startPolling(callback) {
    if (this.isPolling) {
      return;
    }

    this.isPolling = true;
    this.focusCallbacks.push(callback);

    const poll = async () => {
      if (!this.isPolling) {
        return;
      }

      const windowInfo = await this.getFocusedWindow();
      const isFocused = this.isTargetWindow(windowInfo);

      // Only notify if state changed
      if (this.lastFocusedWindow !== isFocused) {
        this.lastFocusedWindow = isFocused;
        this.focusCallbacks.forEach((cb) => {
          try {
            cb(isFocused, windowInfo);
          } catch (error) {
            console.error("[WindowFocusService] Callback error:", error.message);
          }
        });
      }
    };

    this.pollInterval = setInterval(poll, remoteConfig.detection.pollInterval);
    poll(); // Initial check
  }

  /**
   * Stop polling for focus changes
   */
  stopPolling() {
    this.isPolling = false;
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
    this.focusCallbacks = [];
    this.lastFocusedWindow = null;
  }

  /**
   * Add a callback for focus changes
   * @param {(isFocused: boolean, windowInfo: object) => void} callback
   */
  onFocusChange(callback) {
    this.focusCallbacks.push(callback);
    if (!this.isPolling) {
      this.startPolling(() => {});
    }
  }

  /**
   * Remove a focus change callback
   * @param {(isFocused: boolean, windowInfo: object) => void} callback
   */
  offFocusChange(callback) {
    this.focusCallbacks = this.focusCallbacks.filter((cb) => cb !== callback);
    if (this.focusCallbacks.length === 0) {
      this.stopPolling();
    }
  }

  /**
   * Get current detection status
   */
  getStatus() {
    return {
      platform: process.platform,
      isPolling: this.isPolling,
      lastFocusedWindow: this.lastFocusedWindow,
      targetProcesses: remoteConfig.detection.targetProcesses,
      targetTitles: remoteConfig.detection.targetTitles,
    };
  }
}

// Singleton instance
let instance = null;

/**
 * Get the WindowFocusService singleton instance
 * @returns {WindowFocusService}
 */
function getWindowFocusService() {
  if (!instance) {
    instance = new WindowFocusService();
  }
  return instance;
}

module.exports = {
  WindowFocusService,
  getWindowFocusService,
};
