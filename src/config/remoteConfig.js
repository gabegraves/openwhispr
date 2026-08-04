/**
 * Remote Linux Configuration for OpenWispr
 *
 * Configuration for routing transcribed text to a remote Linux machine
 * via SSH when AnyDesk is focused.
 */

const path = require("path");
const os = require("os");
const fs = require("fs");

// Default SSH key paths to check
const DEFAULT_SSH_KEY_PATHS = [
  path.join(os.homedir(), ".ssh", "id_rsa"),
  path.join(os.homedir(), ".ssh", "id_ed25519"),
  path.join(os.homedir(), ".ssh", "id_ecdsa"),
];

/**
 * Find the first available SSH key
 */
function findDefaultSshKey() {
  for (const keyPath of DEFAULT_SSH_KEY_PATHS) {
    try {
      if (fs.existsSync(keyPath)) {
        return keyPath;
      }
    } catch {
      continue;
    }
  }
  return DEFAULT_SSH_KEY_PATHS[0]; // Default to id_rsa even if not found
}

function getEnabled() {
  return process.env.OPENWISPR_REMOTE_ENABLED === "true";
}

function getDebug() {
  return (
    process.env.OPENWISPR_DEBUG === "true" ||
    process.env.OPENWHISPR_LOG_LEVEL === "debug" ||
    process.env.NODE_ENV === "development"
  );
}

function getSshConfig() {
  return {
    host: process.env.OPENWISPR_REMOTE_HOST || "192.168.1.100",
    port: parseInt(process.env.OPENWISPR_REMOTE_PORT, 10) || 22,
    username: process.env.OPENWISPR_REMOTE_USER || os.userInfo().username,
    privateKeyPath:
      process.env.OPENWISPR_REMOTE_SSH_KEY || findDefaultSshKey(),
    // Connection timeout in milliseconds
    connectionTimeout: parseInt(process.env.OPENWISPR_REMOTE_TIMEOUT, 10) || 10000,
    // Keep-alive interval (0 to disable)
    keepAliveInterval: parseInt(process.env.OPENWISPR_REMOTE_KEEPALIVE, 10) || 5000,
  };
}

function getPasteConfig() {
  return {
    // Delay before sending Ctrl+V after setting clipboard (ms)
    prePasteDelay: parseInt(process.env.OPENWISPR_PASTE_DELAY, 10) || 100,
    // Whether to use xdotool's --clearmodifiers flag
    clearModifiers: process.env.OPENWISPR_CLEAR_MODIFIERS !== "false",
    // DISPLAY environment variable for X11 (auto-detected by default)
    display: process.env.OPENWISPR_REMOTE_DISPLAY || ":0",
  };
}

function getDetectionConfig() {
  return {
    // Process names to detect for remote paste routing
    targetProcesses: ["AnyDesk", "AnyDesk.exe"],
    // Window title substrings to match
    targetTitles: ["AnyDesk"],
    // Polling interval for focus detection (ms)
    pollInterval: parseInt(process.env.OPENWISPR_POLL_INTERVAL, 10) || 100,
  };
}

/**
 * Build a fresh remote configuration snapshot from current environment variables.
 */
function buildRemoteConfig() {
  return {
    // Enable/disable remote paste mode
    enabled: getEnabled(),

    // Linux SSH connection settings
    ssh: getSshConfig(),

    // Paste behavior settings
    paste: getPasteConfig(),

    // Window detection settings
    detection: getDetectionConfig(),

    // Logging and debugging
    debug: getDebug(),
  };
}

function getRemoteConfig() {
  return buildRemoteConfig();
}

/**
 * Remote configuration proxy with dynamic getters.
 * Values are resolved from the environment at access time.
 */
const remoteConfig = {
  get enabled() {
    return getEnabled();
  },
  get ssh() {
    return getSshConfig();
  },
  get paste() {
    return getPasteConfig();
  },
  get detection() {
    return getDetectionConfig();
  },
  get debug() {
    return getDebug();
  },
};

/**
 * Load configuration from a JSON file if it exists
 * @param {string} configPath - Path to config file
 * @returns {object} Merged configuration
 */
function loadConfigFromFile(configPath) {
  try {
    if (fs.existsSync(configPath)) {
      const fileConfig = JSON.parse(fs.readFileSync(configPath, "utf8"));
      const baseConfig = getRemoteConfig();
      return mergeConfig(baseConfig, fileConfig);
    }
  } catch (error) {
    console.warn(`Failed to load remote config from ${configPath}:`, error.message);
  }
  return getRemoteConfig();
}

/**
 * Deep merge two configuration objects
 */
function mergeConfig(base, override) {
  const result = { ...base };
  for (const key of Object.keys(override)) {
    if (
      typeof override[key] === "object" &&
      !Array.isArray(override[key]) &&
      override[key] !== null &&
      typeof base[key] === "object" &&
      !Array.isArray(base[key]) &&
      base[key] !== null
    ) {
      result[key] = mergeConfig(base[key], override[key]);
    } else {
      result[key] = override[key];
    }
  }
  return result;
}

/**
 * Validate SSH configuration
 * @returns {{ valid: boolean, errors: string[] }}
 */
function validateConfig() {
  const errors = [];
  const config = getRemoteConfig();

  if (config.enabled) {
    if (!config.ssh.host) {
      errors.push("SSH host is required when remote mode is enabled");
    }
    if (!config.ssh.username) {
      errors.push("SSH username is required when remote mode is enabled");
    }
    if (!config.ssh.privateKeyPath) {
      errors.push("SSH private key path is required when remote mode is enabled");
    } else if (!fs.existsSync(config.ssh.privateKeyPath)) {
      errors.push(`SSH private key not found: ${config.ssh.privateKeyPath}`);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Get the SSH private key contents
 * @returns {string|null} Private key contents or null if not found
 */
function getSshPrivateKey() {
  try {
    const config = getRemoteConfig();
    const keyPath = config.ssh.privateKeyPath;
    if (fs.existsSync(keyPath)) {
      return fs.readFileSync(keyPath, "utf8");
    }
  } catch (error) {
    console.error("Failed to read SSH private key:", error.message);
  }
  return null;
}

module.exports = {
  remoteConfig,
  getRemoteConfig,
  loadConfigFromFile,
  validateConfig,
  getSshPrivateKey,
  findDefaultSshKey,
};
