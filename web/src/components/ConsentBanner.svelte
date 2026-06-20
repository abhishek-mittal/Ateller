<script>
  // First thing the customer sees. Blocks everything behind it until they
  // choose. Copy, styles, and behaviour are exact per
  // __specs__/domains/svelte-ui.md "ConsentBanner" and
  // __specs__/tasks/T010-svelte-shell.md "ConsentBanner.svelte".
  //
  // Dispatches `enable`/`decline` after updating the store so App.svelte can
  // advance its phase machine — the store flags alone can't distinguish
  // "not yet decided" from "decided: browse without gestures" (both `false`).
  import { createEventDispatcher } from "svelte";
  import { useSessionStore } from "../stores/sessionStore.js";

  const dispatch = createEventDispatcher();
  const { giveConsent, declineConsent } = useSessionStore.getState();

  function handleEnable() {
    giveConsent();
    dispatch("enable");
  }

  function handleDecline() {
    declineConsent();
    dispatch("decline");
  }
</script>

<div class="consent-banner" role="dialog" aria-modal="true" aria-labelledby="consent-headline">
  <div class="consent-content">
    <h1 id="consent-headline" class="consent-headline">
      To navigate with your hands, we need camera access.
    </h1>
    <p class="consent-subtext">
      Your camera stays on your device. Nothing is recorded or sent.
    </p>
    <div class="consent-actions">
      <button type="button" class="btn-primary" on:click={handleEnable}>
        Enable camera
      </button>
      <button type="button" class="btn-secondary" on:click={handleDecline}>
        Browse without gestures
      </button>
    </div>
  </div>
</div>

<style>
  .consent-banner {
    position: fixed;
    inset: 0;
    z-index: 100;
    background: rgba(0, 0, 0, 0.85);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .consent-content {
    max-width: 480px;
    padding: 0 24px;
    text-align: center;
  }

  .consent-headline {
    font-family: Georgia, serif;
    font-weight: 400;
    font-size: 28px;
    line-height: 1.3;
    color: rgba(255, 255, 255, 0.95);
    margin: 0 0 16px;
  }

  .consent-subtext {
    font-family:
      -apple-system,
      BlinkMacSystemFont,
      "Segoe UI",
      Roboto,
      sans-serif;
    font-weight: 400;
    font-size: 14px;
    line-height: 1.5;
    color: rgba(255, 255, 255, 0.65);
    margin: 0 0 32px;
  }

  .consent-actions {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
  }

  .btn-primary,
  .btn-secondary {
    font-family:
      -apple-system,
      BlinkMacSystemFont,
      "Segoe UI",
      Roboto,
      sans-serif;
    font-weight: 400;
    cursor: pointer;
    border-radius: 4px;
  }

  .btn-primary {
    background: rgba(255, 255, 255, 0.95);
    color: rgba(0, 0, 0, 0.9);
    border: none;
    font-size: 14px;
    padding: 12px 28px;
  }

  .btn-secondary {
    background: transparent;
    color: rgba(255, 255, 255, 0.55);
    border: 1px solid rgba(255, 255, 255, 0.2);
    font-size: 13px;
    padding: 10px 20px;
  }
</style>
