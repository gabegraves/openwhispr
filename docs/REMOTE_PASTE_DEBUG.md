# Remote Linux Paste Feature - Debug Documentation

## Feature Overview

**Goal**: When user dictates on Windows while AnyDesk is focused (controlling a remote Linux machine), the transcribed text should automatically paste into the focused text field on the remote Linux machine.

**Flow**:
1. User presses hotkey on Windows → OpenWispr records audio
2. Audio is transcribed (locally or via cloud)
3. When pasting, check if AnyDesk is the focused window on Windows
4. If AnyDesk focused → SSH to Linux, set clipboard via xclip, simulate Ctrl+V via xdotool
5. If AnyDesk not focused → Normal local paste

## Current Status: NOT WORKING

Text is NOT pasting into windows/terminals on the Linux machine when AnyDesk is focused.

## Architecture

### Files Involved

| File | Purpose |
|------|---------|
| `src/services/LinuxPasteService.js` | SSH connection, xclip clipboard, xdotool keystroke |
| `src/services/WindowFocusService.js` | Detect if AnyDesk is focused on Windows |
| `src/config/remoteConfig.js` | Configuration (SSH host, user, key, display) |
| `src/helpers/clipboard.js` | Routes paste to remote or local based on focus |
| `.env` | Environment variables for configuration |

### Configuration (.env)

```bash
OPENWISPR_REMOTE_ENABLED=true
OPENWISPR_REMOTE_HOST=10.0.0.140
OPENWISPR_REMOTE_USER=gabriel
OPENWISPR_REMOTE_SSH_KEY=C:\Users\gabeg\.ssh\id_ed25519
OPENWISPR_REMOTE_DISPLAY=:1
OPENWHISPR_LOG_LEVEL=debug
```

### Linux Prerequisites

On the remote Linux machine:
```bash
sudo apt install xdotool xclip
```

The user's ed25519 public key must be in `~/.ssh/authorized_keys` on Linux.

## What Has Been Fixed

### 1. SSH Authentication
- **Problem**: "All configured authentication methods failed"
- **Cause**: ed25519 key on Windows wasn't authorized on Linux
- **Fix**: Added public key to Linux `~/.ssh/authorized_keys`

### 2. X11 Display
- **Problem**: "Can't open display: :0"
- **Cause**: Linux session runs on display `:1`, not `:0`
- **Fix**: Set `OPENWISPR_REMOTE_DISPLAY=:1` in .env

### 3. XAUTHORITY
- **Problem**: X11 commands fail even with correct display
- **Cause**: SSH sessions don't have XAUTHORITY set
- **Fix**: Added `XAUTHORITY=/run/user/1000/gdm/Xauthority` to commands

### 4. xclip Hanging
- **Problem**: xclip hangs indefinitely
- **Cause**: xclip forks and waits for clipboard to be read
- **Fix**: Wrapped with `timeout 2 bash -c '...'`

### 5. PowerShell Script Syntax
- **Problem**: WindowFocusService returning null
- **Cause**: PowerShell here-string syntax breaks when collapsed to single line
- **Fix**: Write script to temp file, use `-File` instead of `-Command`

### 6. Terminal Detection
- **Problem**: Terminals use Ctrl+Shift+V, not Ctrl+V
- **Fix**: Added `isTerminalFocused()` method to detect terminal emulators and use correct keys

## What's Still Broken

The full flow is not working. Possible remaining issues:

### Potential Issue 1: AnyDesk Detection Not Triggering
The `shouldUseRemotePaste()` check may not be detecting AnyDesk correctly during actual paste operations.

**Debug**: Check console for these log messages:
```
🔍 Checking remote paste conditions...
   - remoteEnabled: true
   - platform: win32
   - Focused window: {"processName":"AnyDesk","windowTitle":"...","processId":...}
   → AnyDesk focused: true
🌐 AnyDesk detected - routing to remote Linux paste
```

### Potential Issue 2: Timing/Focus Race Condition
Between when transcription completes and when paste happens, focus may have changed.

### Potential Issue 3: xdotool Sending to Wrong Window
The xdotool `key` command sends to whatever window has focus on Linux at that moment. If focus changed, wrong window receives keystroke.

### Potential Issue 4: Clipboard Not Being Set
xclip may be failing silently even with timeout wrapper.

### Potential Issue 5: Remote Config Not Loaded
The `remoteConfig.enabled` flag may be false despite .env setting.

## How to Debug

### Step 1: Verify SSH Works Manually
From Windows PowerShell:
```powershell
ssh gabriel@10.0.0.140 "echo test"
```

### Step 2: Verify X11 Commands Work via SSH
```powershell
ssh gabriel@10.0.0.140 "export DISPLAY=:1 XAUTHORITY=/run/user/1000/gdm/Xauthority && xdotool getactivewindow"
```

### Step 3: Verify Clipboard + Paste Works
```powershell
ssh gabriel@10.0.0.140 "export DISPLAY=:1 XAUTHORITY=/run/user/1000/gdm/Xauthority && timeout 2 bash -c 'echo -n test | xclip -selection clipboard' ; sleep 0.1 && xdotool key ctrl+v"
```

### Step 4: Check App Logs
Run with debug logging:
```bash
npm run dev
```

Look for these log patterns:
- `🔍 Checking remote paste conditions...` - Is this appearing?
- `🌐 AnyDesk detected` - Is AnyDesk being detected?
- `[LinuxPasteService] Connected to` - Is SSH connecting?
- `[LinuxPasteService] Window class:` - What window is focused on Linux?
- `[LinuxPasteService] Using paste keys:` - Which paste keys are being used?
- `✅ Remote paste successful` or `❌ Remote paste failed` - What's the result?

### Step 5: Test Components Individually

**Test WindowFocusService**:
Add to main.js temporarily:
```javascript
const { getWindowFocusService } = require("./src/services/WindowFocusService");
const wfs = getWindowFocusService();
setInterval(async () => {
  const info = await wfs.getFocusedWindow();
  const isAnyDesk = wfs.isTargetWindow(info);
  console.log("Focused:", info, "IsAnyDesk:", isAnyDesk);
}, 2000);
```

**Test LinuxPasteService**:
```javascript
const { getLinuxPasteService } = require("./src/services/LinuxPasteService");
const lps = getLinuxPasteService();
lps.testConnection().then(console.log);
lps.pasteToLinux("Hello from OpenWispr").then(console.log);
```

## Code Reference

### LinuxPasteService.js - Key Method

```javascript
async pasteToLinux(text) {
  // 1. Connect via SSH if not connected
  // 2. Detect if focused window is terminal
  // 3. Build command:
  //    export DISPLAY=:1 XAUTHORITY=/run/user/1000/gdm/Xauthority &&
  //    timeout 2 bash -c 'echo -n 'text' | xclip -selection clipboard' ;
  //    sleep 0.1 &&
  //    xdotool key [--clearmodifiers] ctrl+v  (or ctrl+shift+v for terminals)
  // 4. Execute via SSH
  // 5. Return success/failure
}
```

### WindowFocusService.js - Key Method

```javascript
async getFocusedWindow() {
  // 1. Write PowerShell script to temp file
  // 2. Execute: powershell.exe -File script.ps1
  // 3. Script uses Win32 GetForegroundWindow() API
  // 4. Returns { processName, windowTitle, processId }
}

isTargetWindow(windowInfo) {
  // Checks if processName contains "AnyDesk" or windowTitle contains "AnyDesk"
}
```

### clipboard.js - Routing Logic

```javascript
async pasteText(text) {
  // Check if we should use remote paste
  if (await this.shouldUseRemotePaste()) {
    // Route to LinuxPasteService
    const result = await this.pasteRemote(text);
    if (result.success) return;
    // Fall back to local on failure
  }
  // Normal local paste
}

async shouldUseRemotePaste() {
  // Returns true if:
  // 1. remoteConfig.enabled === true
  // 2. platform === 'win32'
  // 3. AnyDesk is the focused window
}
```

## Environment Details

- **Windows**: User's development machine
- **Linux**: 10.0.0.140 (local network)
- **Connection**: AnyDesk for remote desktop, SSH for paste commands
- **Display**: `:1` (not default `:0`)
- **XAUTHORITY**: `/run/user/1000/gdm/Xauthority` (GDM on Ubuntu/Debian)

## Recommended Next Steps

1. **Add more logging** to trace exactly where the flow breaks
2. **Test each component in isolation** (SSH, xclip, xdotool, WindowFocusService)
3. **Check if `remoteConfig.enabled` is actually true** at runtime
4. **Verify the paste operation is even being attempted** vs silently skipped
5. **Consider adding a manual test button** in the UI to trigger remote paste without transcription

## Questions to Answer

1. Is the SSH connection being established during paste?
2. Is AnyDesk being detected as focused when paste happens?
3. Is the xclip command setting the clipboard correctly?
4. Is xdotool sending the keystroke?
5. Is the keystroke going to the correct window?
6. Is terminal detection working correctly?

## Related Files to Read

- `src/services/LinuxPasteService.js` - Full implementation
- `src/services/WindowFocusService.js` - Full implementation
- `src/helpers/clipboard.js` - Routing logic (look for `shouldUseRemotePaste` and `pasteRemote`)
- `src/config/remoteConfig.js` - Configuration loading
- `.env` - Current configuration values
