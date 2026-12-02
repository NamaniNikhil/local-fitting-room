'use strict';

// Session clock and error taxonomy.
//
// Ported from the shipped widget's `config.js` and `widget-init.js`:
//   • `SESSION_MAX_IMAGES: 5`, `SESSION_INACTIVITY_SECONDS: 60`,
//     `SESSION_INACTIVITY_ACTION: 'reset'` and the `m:ss` countdown display
//     ("1 min per garment. Drag another garment to restart the clock.").
//   • Distinct copy per failure cause, including the terminal
//     "This item is not supported" state with only a restart path.
//
// Everything here is pure so the policy can be verified without a DOM; the
// widget owns the timers and the rendering.

(() => {
  function formatClock(remainingMs) {
    const total = Math.max(0, Math.ceil(remainingMs / 1000));
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return `${minutes}:${String(seconds).padStart(2, '0')}`;
  }

  function clockState(deadline, now) {
    if (!deadline) return { armed: false, expired: false, remainingMs: 0 };
    const remainingMs = deadline - now;
    return { armed: true, expired: remainingMs <= 0, remainingMs: Math.max(0, remainingMs) };
  }

  // `terminal` cards offer no retry: the request cannot succeed until the user
  // changes something (a different garment, or a server with a backend).
  const ERROR_SPECS = {
    NO_PERSON: {
      title: 'No photo saved',
      sub: 'Add a photo of yourself on the setup page, then come back — it is used for every try-on.',
      action: 'Open setup',
      terminal: false,
    },
    NO_SERVER: {
      title: 'Server not running',
      sub: 'Nothing answered on the local endpoint. Start the server, then retry.',
      action: 'Retry',
      terminal: false,
    },
    NO_MODEL: {
      title: 'Model not loaded',
      sub: 'The server answered, but no backend is ready yet. Check the server README.',
      action: 'Retry',
      terminal: false,
    },
    AUTH: {
      title: 'Server refused the request',
      sub: 'The local server wants its access token. Paste the token it printed at startup into the extension popup, then retry.',
      action: 'Retry',
      terminal: false,
    },
    TIMEOUT: {
      title: 'Took too long',
      sub: 'The server accepted the request but did not answer in time. Large images on CPU can take minutes.',
      action: 'Retry',
      terminal: false,
    },
    UNSUPPORTED: {
      title: 'This item is not supported',
      sub: 'That image is not a garment this build can render. Try a product photo of clothing.',
      action: 'Restart',
      terminal: true,
    },
    GARMENT: {
      title: "Couldn't load that image",
      sub: 'That image could not be read.',
      action: 'Retry',
      terminal: false,
    },
    EMPTY: {
      title: "We couldn't process that",
      sub: 'The server returned no image.',
      action: 'Try again',
      terminal: false,
    },
    SERVER: {
      title: "We couldn't process that",
      sub: 'Something went wrong.',
      action: 'Try again',
      terminal: false,
    },
  };

  // The server's own message is more specific than the generic copy, so it
  // replaces `sub` when present — except for the terminal card, where the
  // cause is already the whole story.
  function errorSpec(code, detail) {
    const base = ERROR_SPECS[code] || ERROR_SPECS.SERVER;
    const text = typeof detail === 'string' && detail.trim() ? detail.trim() : '';
    return {
      title: base.title,
      sub: text && !base.terminal ? text : base.sub,
      action: base.action,
      terminal: base.terminal,
    };
  }

  function sessionEndedSpec(info) {
    const data = info || {};
    const used = Number(data.used) || 0;
    const max = Number(data.max) || 0;
    const seconds = Number(data.seconds) || 0;

    if (data.reason === 'limit') {
      return {
        title: "You're out of try-ons.",
        sub: `${used} of ${max} try-ons used. Start a new session to keep going.`,
      };
    }
    return {
      title: data.reason === 'timeout' ? 'Your session timed out.' : 'Your session is up.',
      sub: `${seconds}s without activity on this garment. Start a new session to keep going.`,
    };
  }

  const api = { formatClock, clockState, errorSpec, sessionEndedSpec, ERROR_SPECS };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  if (typeof window !== 'undefined') {
    window.__ltryon = window.__ltryon || {};
    window.__ltryon.session = api;
  }
})();
