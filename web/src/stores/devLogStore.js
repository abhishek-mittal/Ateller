// devLogStore — Development logging store for gesture engine debugging.
// Only active when VITE_DEV_MODE=true. Logs are kept in memory and
// can be exported for analysis.

import { writable } from "svelte/store";

const MAX_LOGS = 500;

function createDevLogStore() {
  const { subscribe, update, set } = writable([]);

  let logId = 0;

  return {
    subscribe,

    /**
     * Add a log entry
     * @param {string} level - 'info' | 'warn' | 'error' | 'gesture' | 'debug'
     * @param {string} category - 'gesture' | 'engine' | 'classifier' | 'smoother' | 'analytics' | 'system'
     * @param {string} message
     * @param {object} [data] - optional structured data
     */
    log(level, category, message, data = null) {
      update(logs => {
        const newLog = {
          id: ++logId,
          timestamp: Date.now(),
          level,
          category,
          message,
          data
        };

        // Keep only the last MAX_LOGS entries
        const newLogs = [...logs, newLog];
        if (newLogs.length > MAX_LOGS) {
          return newLogs.slice(-MAX_LOGS);
        }
        return newLogs;
      });
    },

    /** Clear all logs */
    clear() {
      set([]);
      logId = 0;
    },

    /** Export logs as JSON */
    export() {
      let logs;
      subscribe(l => { logs = l; })();
      return JSON.stringify(logs, null, 2);
    },

    // Convenience methods
    info(category, message, data) {
      this.log('info', category, message, data);
    },

    warn(category, message, data) {
      this.log('warn', category, message, data);
    },

    error(category, message, data) {
      this.log('error', category, message, data);
    },

    gesture(message, data) {
      this.log('gesture', 'gesture', message, data);
    },

    debug(category, message, data) {
      this.log('debug', category, message, data);
    }
  };
}

export const devLogStore = createDevLogStore();

// Global helper for non-component code
export function logGesture(level, category, message, data) {
  if (import.meta.env.VITE_DEV_MODE) {
    devLogStore.log(level, category, message, data);
  }
}
