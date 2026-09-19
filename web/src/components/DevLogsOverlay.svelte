<!--
  DevLogsOverlay — Premium floating logs window for development debugging.
  Only renders when VITE_DEV_MODE=true (set in .env for local development).

  Features:
  - Draggable floating panel (right side, default)
  - Real-time gesture engine logs
  - Filterable by log level and category
  - Auto-scroll with pause on hover
  - Export logs functionality
-->
<script>
  import { onMount, onDestroy } from "svelte";
  import { devLogStore } from "../stores/devLogStore.js";

  const DEFAULT_WIDTH = 400;
  const DEFAULT_HEIGHT = 320;
  const MIN_WIDTH = 280;
  const MIN_HEIGHT = 180;

  let logs = [];
  let filteredLogs = [];
  let selectedLevels = new Set(['info', 'warn', 'error', 'gesture']);
  let selectedCategories = new Set(['gesture', 'engine', 'classifier', 'smoother', 'analytics']);
  let isMinimized = false;
  let isDragging = false;
  let isResizing = false;
  let position = { x: window.innerWidth - DEFAULT_WIDTH - 24, y: 280 };
  let size = { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT };
  let dragOffset = { x: 0, y: 0 };
  let resizeStart = { x: 0, y: 0, width: 0, height: 0 };
  let logsContainer;
  let autoScroll = true;
  let unsubscribe;

  const LEVEL_COLORS = {
    info: { bg: 'rgba(59, 130, 246, 0.15)', text: '#60a5fa', border: 'rgba(59, 130, 246, 0.3)' },
    warn: { bg: 'rgba(245, 158, 11, 0.15)', text: '#fbbf24', border: 'rgba(245, 158, 11, 0.3)' },
    error: { bg: 'rgba(239, 68, 68, 0.15)', text: '#f87171', border: 'rgba(239, 68, 68, 0.3)' },
    gesture: { bg: 'rgba(52, 211, 153, 0.15)', text: '#34d399', border: 'rgba(52, 211, 153, 0.3)' },
    debug: { bg: 'rgba(139, 92, 246, 0.15)', text: '#a78bfa', border: 'rgba(139, 92, 246, 0.3)' }
  };

  const CATEGORY_ICONS = {
    gesture: '👋',
    engine: '⚙️',
    classifier: '🎯',
    smoother: '📊',
    analytics: '📈',
    system: '🔧'
  };

  $: {
    filteredLogs = logs.filter(log =>
      selectedLevels.has(log.level) &&
      selectedCategories.has(log.category)
    );
  }

  $: if (filteredLogs.length > 0 && autoScroll && logsContainer) {
    setTimeout(() => {
      logsContainer.scrollTop = logsContainer.scrollHeight;
    }, 0);
  }

  onMount(() => {
    unsubscribe = devLogStore.subscribe(storeLogs => {
      logs = storeLogs;
    });

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);

    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  });

  onDestroy(() => {
    if (unsubscribe) unsubscribe();
  });

  function handleMouseDown(e) {
    isDragging = true;
    dragOffset = {
      x: e.clientX - position.x,
      y: e.clientY - position.y
    };
  }

  function handleResizeStart(e) {
    e.stopPropagation();
    isResizing = true;
    resizeStart = {
      x: e.clientX,
      y: e.clientY,
      width: size.width,
      height: size.height
    };
  }

  function handleMouseMove(e) {
    if (isDragging) {
      position = {
        x: Math.max(0, Math.min(window.innerWidth - size.width, e.clientX - dragOffset.x)),
        y: Math.max(0, Math.min(window.innerHeight - (isMinimized ? 40 : size.height), e.clientY - dragOffset.y))
      };
    }
    if (isResizing) {
      size = {
        width: Math.max(MIN_WIDTH, resizeStart.width + (e.clientX - resizeStart.x)),
        height: Math.max(MIN_HEIGHT, resizeStart.height + (e.clientY - resizeStart.y))
      };
    }
  }

  function handleMouseUp() {
    isDragging = false;
    isResizing = false;
  }

  function toggleMinimize() {
    isMinimized = !isMinimized;
  }

  function toggleLevel(level) {
    if (selectedLevels.has(level)) {
      selectedLevels.delete(level);
    } else {
      selectedLevels.add(level);
    }
    selectedLevels = selectedLevels; // Trigger reactivity
  }

  function toggleCategory(category) {
    if (selectedCategories.has(category)) {
      selectedCategories.delete(category);
    } else {
      selectedCategories.add(category);
    }
    selectedCategories = selectedCategories; // Trigger reactivity
  }

  function clearLogs() {
    devLogStore.clear();
  }

  function exportLogs() {
    const data = JSON.stringify(logs, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `atelier-logs-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function formatTime(timestamp) {
    const date = new Date(timestamp);
    return date.toLocaleTimeString('en-US', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      fractionalSecondDigits: 3
    });
  }

  function handleMouseEnter() {
    autoScroll = false;
  }

  function handleMouseLeave() {
    autoScroll = true;
  }
</script>

{#if !isMinimized}
  <div
    class="dev-logs-overlay"
    style="left: {position.x}px; top: {position.y}px; width: {size.width}px; height: {size.height}px;"
    class:dragging={isDragging}
    class:resizing={isResizing}
  >
    <!-- Header -->
    <div class="overlay-header" on:mousedown={handleMouseDown} role="button" tabindex="0">
      <div class="header-left">
        <svg class="header-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="4 17 10 11 4 5"></polyline>
          <line x1="12" y1="19" x2="20" y2="19"></line>
        </svg>
        <span class="header-title">Gesture Logs</span>
        <span class="log-count">{filteredLogs.length}</span>
      </div>
      <div class="header-actions">
        <button class="action-btn" on:click={clearLogs} title="Clear logs" aria-label="Clear logs">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
          </svg>
        </button>
        <button class="action-btn" on:click={exportLogs} title="Export logs" aria-label="Export logs">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
            <polyline points="7 10 12 15 17 10"></polyline>
            <line x1="12" y1="15" x2="12" y2="3"></line>
          </svg>
        </button>
        <button class="minimize-btn" on:click={toggleMinimize} aria-label="Minimize">
          <svg width="12" height="12" viewBox="0 0 12 12">
            <line x1="2" y1="6" x2="10" y2="6" stroke="currentColor" stroke-width="1.5"/>
          </svg>
        </button>
      </div>
    </div>

    <!-- Filters -->
    <div class="filters-bar">
      <div class="filter-group">
        <span class="filter-label">Level:</span>
        {#each ['info', 'warn', 'error', 'gesture'] as level}
          <button
            class="filter-chip"
            class:active={selectedLevels.has(level)}
            style="--chip-color: {LEVEL_COLORS[level]?.text || '#9ca3af'}"
            on:click={() => toggleLevel(level)}
          >
            {level}
          </button>
        {/each}
      </div>
    </div>

    <!-- Logs list -->
    <div
      class="logs-container"
      bind:this={logsContainer}
      on:mouseenter={handleMouseEnter}
      on:mouseleave={handleMouseLeave}
    >
      {#if filteredLogs.length === 0}
        <div class="empty-state">
          <span class="empty-icon">📝</span>
          <span class="empty-text">No logs yet</span>
          <span class="empty-subtext">Gesture events will appear here</span>
        </div>
      {:else}
        <div class="logs-list">
          {#each filteredLogs as log (log.id)}
            <div
              class="log-entry"
              style="
                --level-bg: {LEVEL_COLORS[log.level]?.bg || 'rgba(107, 114, 128, 0.15)'};
                --level-text: {LEVEL_COLORS[log.level]?.text || '#9ca3af'};
                --level-border: {LEVEL_COLORS[log.level]?.border || 'rgba(107, 114, 128, 0.3)'}
              "
            >
              <div class="log-meta">
                <span class="log-time">{formatTime(log.timestamp)}</span>
                <span class="log-category">{CATEGORY_ICONS[log.category] || '•'} {log.category}</span>
              </div>
              <div class="log-message">{log.message}</div>
              {#if log.data}
                <pre class="log-data">{JSON.stringify(log.data, null, 2)}</pre>
              {/if}
            </div>
          {/each}
        </div>
      {/if}
    </div>

    <!-- Resize handle -->
    <div class="resize-handle" on:mousedown={handleResizeStart}></div>
  </div>
{:else}
  <!-- Minimized state -->
  <div
    class="dev-logs-overlay minimized"
    style="left: {position.x}px; top: {position.y}px;"
    class:dragging={isDragging}
  >
    <div class="overlay-header" on:mousedown={handleMouseDown} role="button" tabindex="0">
      <div class="header-left">
        <svg class="header-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="4 17 10 11 4 5"></polyline>
          <line x1="12" y1="19" x2="20" y2="19"></line>
        </svg>
        <span class="header-title">Logs</span>
        <span class="log-count">{filteredLogs.length}</span>
      </div>
      <button class="minimize-btn" on:click={toggleMinimize} aria-label="Expand">
        <svg width="12" height="12" viewBox="0 0 12 12">
          <rect x="2" y="5" width="8" height="2" fill="currentColor"/>
          <rect x="5" y="2" width="2" height="8" fill="currentColor"/>
        </svg>
      </button>
    </div>
  </div>
{/if}

<style>
  .dev-logs-overlay {
    position: fixed;
    z-index: 9998;
    background: rgba(17, 24, 39, 0.95);
    border: 1px solid rgba(99, 102, 241, 0.3);
    border-radius: 12px;
    overflow: hidden;
    box-shadow:
      0 25px 50px -12px rgba(0, 0, 0, 0.5),
      0 0 0 1px rgba(255, 255, 255, 0.05) inset;
    backdrop-filter: blur(20px);
    font-family: system-ui, -apple-system, sans-serif;
    user-select: none;
    display: flex;
    flex-direction: column;
    transition: box-shadow 0.2s ease;
  }

  .dev-logs-overlay.dragging,
  .dev-logs-overlay.resizing {
    box-shadow:
      0 35px 60px -15px rgba(0, 0, 0, 0.6),
      0 0 0 1px rgba(99, 102, 241, 0.2) inset;
  }

  .dev-logs-overlay.minimized {
    width: 160px;
    height: auto;
  }

  .overlay-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 12px;
    background: linear-gradient(180deg, rgba(31, 41, 55, 0.8) 0%, rgba(17, 24, 39, 0.9) 100%);
    border-bottom: 1px solid rgba(99, 102, 241, 0.2);
    cursor: grab;
    flex-shrink: 0;
  }

  .dev-logs-overlay.dragging .overlay-header {
    cursor: grabbing;
  }

  .header-left {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .header-icon {
    color: rgba(99, 102, 241, 0.8);
  }

  .header-title {
    font-size: 12px;
    font-weight: 500;
    color: rgba(243, 244, 246, 0.9);
    letter-spacing: 0.02em;
  }

  .log-count {
    font-size: 10px;
    font-weight: 600;
    color: rgba(156, 163, 175, 0.8);
    background: rgba(55, 65, 81, 0.5);
    padding: 2px 6px;
    border-radius: 10px;
    font-variant-numeric: tabular-nums;
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .action-btn,
  .minimize-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    border: none;
    background: rgba(55, 65, 81, 0.5);
    border-radius: 6px;
    color: rgba(156, 163, 175, 0.8);
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .action-btn:hover,
  .minimize-btn:hover {
    background: rgba(75, 85, 99, 0.7);
    color: rgba(243, 244, 246, 0.9);
  }

  .filters-bar {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 12px;
    background: rgba(17, 24, 39, 0.6);
    border-bottom: 1px solid rgba(99, 102, 241, 0.1);
    flex-shrink: 0;
  }

  .filter-group {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .filter-label {
    font-size: 10px;
    color: rgba(107, 114, 128, 0.8);
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }

  .filter-chip {
    font-size: 10px;
    font-weight: 500;
    padding: 3px 8px;
    border-radius: 6px;
    border: 1px solid transparent;
    background: rgba(55, 65, 81, 0.4);
    color: rgba(156, 163, 175, 0.8);
    cursor: pointer;
    transition: all 0.15s ease;
    text-transform: capitalize;
  }

  .filter-chip:hover {
    background: rgba(75, 85, 99, 0.5);
  }

  .filter-chip.active {
    background: var(--chip-color);
    color: rgba(17, 24, 39, 0.9);
    border-color: var(--chip-color);
  }

  .logs-container {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    padding: 8px;
    background: rgba(0, 0, 0, 0.3);
  }

  .logs-container::-webkit-scrollbar {
    width: 6px;
  }

  .logs-container::-webkit-scrollbar-track {
    background: transparent;
  }

  .logs-container::-webkit-scrollbar-thumb {
    background: rgba(99, 102, 241, 0.3);
    border-radius: 3px;
  }

  .logs-container::-webkit-scrollbar-thumb:hover {
    background: rgba(99, 102, 241, 0.5);
  }

  .empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    gap: 8px;
    color: rgba(107, 114, 128, 0.8);
  }

  .empty-icon {
    font-size: 24px;
    opacity: 0.5;
  }

  .empty-text {
    font-size: 13px;
    font-weight: 500;
  }

  .empty-subtext {
    font-size: 11px;
    opacity: 0.7;
  }

  .logs-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .log-entry {
    padding: 10px 12px;
    background: var(--level-bg);
    border: 1px solid var(--level-border);
    border-radius: 8px;
    font-size: 12px;
  }

  .log-meta {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 4px;
  }

  .log-time {
    font-size: 10px;
    color: rgba(156, 163, 175, 0.7);
    font-variant-numeric: tabular-nums;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  }

  .log-category {
    font-size: 10px;
    font-weight: 500;
    color: rgba(156, 163, 175, 0.8);
    text-transform: capitalize;
  }

  .log-message {
    color: var(--level-text);
    line-height: 1.4;
    word-break: break-word;
  }

  .log-data {
    margin-top: 6px;
    padding: 6px 8px;
    background: rgba(0, 0, 0, 0.3);
    border-radius: 4px;
    font-size: 10px;
    color: rgba(156, 163, 175, 0.9);
    overflow-x: auto;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    white-space: pre-wrap;
    word-break: break-all;
  }

  .resize-handle {
    position: absolute;
    bottom: 0;
    right: 0;
    width: 16px;
    height: 16px;
    cursor: nwse-resize;
    background: linear-gradient(135deg, transparent 50%, rgba(99, 102, 241, 0.3) 50%);
    border-bottom-right-radius: 12px;
  }

  .resize-handle:hover {
    background: linear-gradient(135deg, transparent 50%, rgba(99, 102, 241, 0.5) 50%);
  }
</style>
