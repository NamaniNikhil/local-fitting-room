# ADR 0001: Image-level try-on, not realtime video

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

The extension places a fitting-room control on product pages. The user has a
still portrait saved and chooses a garment image. The system must produce
something that shows that garment on that person, using inference that may run
on a local GPU or on a hosted image model.

Realtime video would require a capture pipeline, frame transport, a streaming
protocol, frame-level masking, and a model that can sustain interactive frame
rates. The project has no build step, no streaming infrastructure, and a
single-maintainer scope. It also has to work with a hosted request/response
image API that returns one buffered image per call.

## Decision

Try-on is **image-level**: one portrait plus one garment image produces one
still image, returned as a data URL and displayed in the widget.

The request carries two images and an optional category. The server validates
the body, calls the backend once, and returns one encoded image with its MIME
type. The extension shows a busy state, applies a 180-second budget, and treats
a missing response as a retryable timeout. There is no frame loop, no streaming
socket, and no pose tracking in the request path.

## Alternatives considered

- **Realtime video with a streaming transport.** Rejected: it requires a
  stateful protocol, frame scheduling, and a model path that neither backend
  provides. It would also make the privacy story worse by continuously sending
  camera frames.
- **In-browser inference with WebGPU/WebAssembly.** Rejected for this release:
  model size, memory limits, browser coverage, and the absence of a packaging
  step make it a project of its own. It remains a possible future backend, not
  a reason to block the server design.
- **Server-push progress with partial previews.** Rejected: it adds protocol
  surface and failure modes for little user value. A single request with a
  clear timeout is easier to reason about across both backends.
- **Client-side compositing without a model.** Rejected: pasting a garment
  rectangle over a torso is not a try-on and would misrepresent the result.

## Consequences

- The user waits for a complete render. Slow local inference can take minutes;
  the UI must communicate that instead of appearing hung.
- The hosted backend fits naturally, because it is already request/response.
- No temporal consistency, pose tracking, or garment physics. Results are
  judged as still images.
- The session budget (5 try-ons, 60-second inactivity reset) exists partly
  because each render is expensive; it is a product limit, not a technical one.
- Any future video feature is a new decision with a new ADR, not an incremental
  extension of this one.
