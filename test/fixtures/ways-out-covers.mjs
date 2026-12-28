/**
 * What each row of the "What can leave" page covers in `src/` (test/ways-out.test.mjs). Keyed by `WAYS[].key` in
 * src/ways-out.ts: `files` open its connections or start its programs, `hosts` are the ones those files name in code (a
 * host from a setting is not), and `tools` send their argument text that way (src/outgoing-rail.ts). When the test
 * fails on a new file, host or tool, first ask whether the page needs a new row; only then add it here.
 */
export const COVERS = {
  "chat-models": { files: ["src/llm.ts", "src/model-probe.ts", "src/provider-test.ts"], hosts: ["api.openai.com"], tools: ["study_answer", "study_cards", "study_check", "study_explain", "study_interview", "study_listen", "study_spar"] },
  "search-index": { files: ["src/memory/rag.ts"] },
  "meeting-notes": { files: [] },
  "speech": { files: ["src/senses/voice.ts"] },
  "images": { files: ["src/comfy.ts", "src/tools/generate-image.ts"], tools: ["generate_image"] },
  "web-search": { files: ["src/tools/web-search.ts"], hosts: ["api.tavily.com", "duckduckgo.com"], tools: ["study_resources", "web_search"] },
  "web-pages": { files: ["src/browser-check.ts", "src/tools/browser.ts", "src/tools/web-read.ts"], tools: ["browser", "web_read"] },
  "site-audit": { files: ["src/siteaudit/measure.ts", "src/siteaudit/proxy.ts", "src/tools/site-audit.ts"], tools: ["site_audit"] },
  "gift-pages": { files: ["src/headsup/research/cards.ts", "src/headsup/research/net.ts", "src/headsup/research/run.ts"], hosts: ["www.google.com"] },
  "weather": { files: ["src/tools/weather.ts"], hosts: ["api.open-meteo.com", "geocoding-api.open-meteo.com"], tools: ["weather", "weather_alerts"] },
  "model-releases": { files: ["src/tools/mlx-fit.ts"], hosts: ["huggingface.co"] },
  "flights": { files: ["src/headsup/watch/flight.ts"], hosts: ["aerodatabox.p.rapidapi.com"] },
  "drives": { files: ["src/headsup/watch/travel.ts"], hosts: ["api.tomtom.com"] },
  "google-read": { files: ["src/google/auth.ts", "src/google/client.ts"], hosts: ["accounts.google.com", "gmail.googleapis.com", "oauth2.googleapis.com", "www.googleapis.com"], tools: ["calendar_find", "gmail_search"] },
  "google-write": { files: ["src/google/write.ts"], hosts: ["gmail.googleapis.com", "oauth2.googleapis.com", "www.googleapis.com"], tools: ["calendar_write", "draft", "gmail_triage"] },
  "mcp": { files: ["src/mcp/client.ts", "src/mcp/stdio.ts"] },
  "code": { files: ["src/git-exec.ts", "src/tools/run-command.ts"], tools: ["git_write"] },
  "instagram": { files: ["src/instagram/api.ts", "src/instagram/runner.ts", "src/instagram/edit.ts"], hosts: ["graph.facebook.com"], tools: ["instagram_approve", "instagram_publish"] },
  "social": { files: ["src/bluesky/api.ts", "src/social/edit.ts", "src/social/http.ts", "src/social/runner.ts", "src/threads/api.ts"], hosts: ["bsky.app", "bsky.social", "graph.threads.net", "video.bsky.app"] },
  "hosted-media": { files: ["src/instagram/media.ts"] },
  "push": { files: ["src/push/apns.ts"], hosts: ["api.push.apple.com", "api.sandbox.push.apple.com"], tools: ["notify"] },
  "mac-apps": { files: ["src/tools/apple.ts", "src/tools/mac-control.ts"], tools: ["mac_control"] },
  "dashboard": { files: ["src/server.ts"] },
};

/**
 * Files the test's scan finds that open no way out, each with its reason. A reason, not a flag: the next reader has to
 * be able to check it.
 */
export const NOT_A_WAY = {
  "src/attachments.ts": "runs sips on this machine to shrink a picture",
  "src/carousel/render.ts": "opens a headless Chrome on a page made from local files, to draw slides",
  "src/dashboard-address.ts": "works out whether an address is this dashboard; it only looks names up",
  "src/eval/injection-cli.ts": "starts a copy of itself for a test run a person asks for; its model calls go through src/llm.ts",
  "src/eval/injection.ts": "a test run a person starts; it wraps fetch to block and record connections",
  "src/eval/prompts-cli.ts": "starts a copy of itself for a test run a person asks for; its model calls go through src/llm.ts",
  "src/headsup/morning.ts": "reads the calendar through src/google/client.ts",
  "src/inbox/ocr.ts": "runs a text reader on this machine",
  "src/meetings/audio.ts": "runs ffmpeg and whisper on this machine",
  "src/meetings/diarize.ts": "runs the speaker model on this machine",
  "src/meetings/session.ts": "runs the recorder on this machine",
  "src/notify.ts": "shows a banner on this Mac; a push goes through src/push/apns.ts",
  "src/projects/extract.ts": "runs file converters on this machine",
  "src/providers.ts": "classes addresses; it looks home names up and sends nothing",
  "src/senses/dictate.ts": "runs whisper on this machine",
  "src/senses/listen.ts": "runs the recorder and whisper on this machine",
  "src/styles/learn.ts": "reads sent mail through src/google/client.ts",
  "src/tools/scaffold-ios.ts": "runs Xcode's tools on this machine",
};
