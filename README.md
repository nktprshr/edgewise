# Edgewise

**Why is this page slow? Is it the server, the network, or the page itself?**

Edgewise is a Chrome extension for people who troubleshoot websites. It measures a page without DevTools, maps the CDN servers that delivered it, and asks a model of your choice to explain the cause.

- **Overview:** Core Web Vitals, a page load timeline, and rule-based insights
- **Agent (new in week 3):** runs experiments to answer questions such as "which trackers slow this page down the most?"
- **Diagnose (week 2):** one main cause, what a visitor can do, and what the site owner should fix
- **Requests, Paths, Edge map:** every request, the CDN route it took, and where it came from
- **Export HAR:** for deeper analysis

It is plain JavaScript (Manifest V3) with no build step.

## Week 3: an agent that runs experiments

Ask "Which trackers slow this page down the most, and how much faster is it without them?" A model can't answer that alone: it can't load the page, time it, or block anything. Edgewise gives it four tools and lets it choose the next step from each result.

### The loop

```
Query 1  [question]                                     -> tool call -> result
Query 2  [question, call 1, result 1]                   -> tool call -> result
Query 3  [question, call 1, result 1, call 2, result 2] -> final answer
```

The model remembers nothing between queries, so [`agent/agent.js`](agent/agent.js) sends the whole history every time. The side panel shows each query, the model's reason, the tool call and the result as they happen. A run gets at most 6 tool calls, enforced in code, because one experiment can take a minute. After that the model has to answer from the results it has.

### The tools

All four are in [`agent/tools.js`](agent/tools.js), each with a described JSON Schema. Every call must include a short `reason`, which the panel shows.

| Tool | Arguments | What it does |
|---|---|---|
| `measure_page` | `url` | Loads the page 3 times in a background tab, skipping the browser cache. Returns the median, fastest and slowest load |
| `find_trackers` | `url` | Lists the known trackers on the page: company, purpose, requests and size |
| `measure_without` | `url`, `companies` | Loads the page 3 times with the chosen trackers and 3 times with them blocked, taking turns. Returns both times and whether the difference is clear |
| `watch_page` | `url`, `limit_ms`, `every_minutes` | Keeps checking the page and shows a Chrome notification when it goes over the limit. Stops after 200 checks |

**Errors tell the model what to do next.** For example, a wrong company name returns:

```json
{ "error": "Not found on this page: Nope Inc", "try_next": "Use only these names: Google Ads, Taboola, ..." }
```

**Code decides whether a difference is real, not the model.** It counts as clear only if every load on one side beat every load on the other and the medians differ by at least 5%. Otherwise the agent is told not to claim that blocking helped or hurt.

### Examples

Real runs on `www.deccanherald.com` with `gemini-3.8-flash`, 24 December 2026. The logs are unedited exports.

| Question | Tools used | Outcome | Log |
|---|---|---|---|
| Which trackers slow this page down the most, and how much faster is it without them? | `find_trackers`, then `measure_without` ×4 | Google Ads: 1.0 s (34%) faster without it. All 10 trackers: 1.5 s (57%) faster without them. Taboola and Microsoft Clarity: too close to call | [log](logs/which-trackers-slow-this-page.md) |
| Is this page really slow, or did I just get one bad load? | `measure_page` | Consistently slow: 3.1 to 4.4 s over 3 loads, median 3.7 s | [log](logs/is-this-page-really-slow.md) |
| Tell me when this page takes longer than 5 seconds to load. | `watch_page` | Checks every 5 minutes; it took 2.7 s at the time | [log](logs/tell-me-when-it-is-slow.md) |

### Try it

1. Add a Gemini API key in **Settings**.
2. Open a website, click Edgewise, then **Agent**.
3. Pick a question and click **Run agent**. Keep Chrome open; a run can take a few minutes.
4. **Export log** saves the conversation, tool calls and results as Markdown, even if you stopped the run early. The API key is never in it.

### Limits

- "Load time" is the browser's load event. Background tabs don't draw, so visual measures such as LCP aren't available.
- Pages load with your normal cookies, so a page you're signed in to is measured as you see it.
- The tracker list ([`lib/trackers.js`](lib/trackers.js)) is hand-written. Other companies are reported as unrecognised, not guessed.
- Blocking one tracker also stops anything it would have loaded, so savings for separate companies don't add up.
- Three loads per side catch big differences. Small ones are reported as too close to call.
- Google receives your question, the page address without its query string, and the tool results. It gets no page content.

## Week 2: validated, streaming AI diagnosis

| Requirement | Where it is |
|---|---|
| Connect to a model | [`ai/providers.js`](ai/providers.js): Claude Haiku, Gemini Flash, and a local model through Ollama |
| Streaming | [`ai/providers.js`](ai/providers.js) reads the stream; [`ai/diagnose.js`](ai/diagnose.js) (`parsePartial`) shows JSON while it is still arriving |
| JSON that follows a schema | [`ai/schema.js`](ai/schema.js): `SCHEMA` |
| Validate every reply | [`ai/schema.js`](ai/schema.js): `check()` |
| Retry once, including the error | [`ai/diagnose.js`](ai/diagnose.js): `run()` and `retryPrompt()` |
| Same tasks on several models | [`eval/`](eval/): 12 saved reports with known answers, and the page that runs them |
| Tests | [`tests/`](tests/): 54 tests that run without API keys, including 20 for the agent |

### Results

| Model | Success | Matches schema, first try | All checks, first try | All checks, after retry | Median latency | Cost per 1,000 |
| --- | --- | --- | --- | --- | --- | --- |
| qwen3.5:4b-q4_K_M (local, Apple M6) | 9/12 (75%) | 12/12 (100%) | 9/12 (75%) | 12/12 (100%) | 7.1 s | No API cost |
| gemini-3.8-flash | 12/12 (100%) | 12/12 (100%) | 12/12 (100%) | 12/12 (100%) | 2.9 s | $1.75 |
| claude-haiku-5-5 | 11/12 (92%) | 11/12 (92%) | 11/12 (92%) | 12/12 (100%) | 3.4 s | $0.66 |

One run per model on 17 December 2026, with each API asked to enforce the schema. Costs are in US dollars, calculated from the tokens used and that day's list prices, including retries and thinking. Latency includes retries.

- **Success:** the final reply was valid and named the expected cause.
- **Matches schema:** the reply was JSON with the right fields, types, allowed values and lengths.
- **All checks:** it also cited only facts in the report and gave only advice those facts support.

Every reply and validation error is in [`eval/results.json`](eval/results.json).

**What we learned**

- **Gemini Flash** got every report right on the first try and was the fastest. It cost about 2.7 times as much as Claude Haiku.
- **Claude Haiku** cost the least of the two paid models. It once listed 5 pieces of evidence when the limit is 4, and the retry fixed it. Its one wrong answer blamed the page on a site that was already fast.
- **Qwen** ran on the laptop for free but took about twice as long. It needed three retries: two for citing facts that weren't in the report, and one for advice the facts didn't support. It found problems on two fast sites and blamed the server for a delay caused by distance.
- **Every wrong answer was valid JSON.** A schema makes a reply usable, not correct. That is why success is measured separately.
- With only 12 reports, one answer moves a score by 8 points, so the gap between Gemini and Claude is too small to call a winner on accuracy.

### How a reply is checked

1. **Parse:** is it JSON?
2. **Schema:** are the fields, types, allowed values and lengths right?
3. **Evidence:** does it cite only facts that are in the report, and give only advice those facts support? For example, "close some tabs" is rejected unless memory is low or the CPU is busy, and "try another network" is rejected unless at least 3 other sites were also slow. Chrome's own connection-speed estimate isn't enough on its own, because it is partly based on the page being diagnosed.

If a check fails, Edgewise sends the exact errors back and asks once more. If the second reply also fails, it shows no diagnosis.

Each API is also asked to enforce the schema. The APIs don't support length limits, and they can't know which evidence is real, so replies are always checked here too. When a retry happens, the Diagnose tab shows which check failed and why, and **Compare models** marks the reports that needed one.

### What the model sees

A short list of named measurements, built in [`ai/facts.js`](ai/facts.js). Open **Raw reply and report** to see exactly what was sent. It includes the site's host name and the name of its largest file, but no page text, page title, full URLs or query strings. Nothing is sent until you click **Diagnose**.

To tell "this site is slow" from "everything is slow for you", Edgewise remembers how fast your last 20 sites responded, until you close Chrome. The model gets only the count and the median, not the site names.

### Set up the models

Open **Diagnose → Settings**.

- **Gemini or Claude:** paste your own API key. Keys are stored unencrypted in this browser profile (`chrome.storage.local`). They don't sync to other devices, web pages can't read them, and uninstalling Edgewise deletes them. No keys are in this repository.
- **Local:** install [Ollama](https://ollama.com), then run `ollama pull qwen3.5:4b-q4_K_M` (3.3 GB). Ollama refuses requests from Chrome extensions by default; Settings shows the commands that allow this one.

### Reproduce the results

Open **Diagnose → Compare models**, choose the models and click **Run comparison**. **Copy table as Markdown** gives you the table above, and **Download all results** saves every reply and validation error.

To run the tests, serve this folder (`python3 -m http.server`) and open `/tests/tests.html`.

### Limits

- The 12 reports are hand-written, and one is modelled on a real site. They test clear-cut causes, so real pages will be harder.
- Each model runs each report once. Results vary a little between runs.
- The evidence check confirms that cited facts exist. It can't confirm that every sentence the model writes is true.
- Chrome reports connection speed only up to 10 Mbps, so faster connections all look the same.

## Install (2 minutes)

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick this `edgewise` folder.
4. Pin Edgewise from the puzzle-piece menu.
5. Open any website and **reload it once**. Edgewise has to watch the page load to see its requests.

After you edit the code, press the ↻ on the Edgewise card in `chrome://extensions`, then reload the page you're testing.

## How it works

| Piece | File | What it does |
|---|---|---|
| Content script | `content.js` | Runs inside each page and reads the browser's Performance APIs (Navigation Timing, Resource Timing, LCP, CLS, INP) |
| Background worker | `background.js` | Watches every request with `chrome.webRequest`: server IP, status, cache, CDN headers. Sets the badge |
| CDN detective | `lib/cdn.js` | Reads `cf-ray`, `x-amz-cf-pop`, `x-served-by`, `x-vercel-id` and similar headers to find the edge airport code |
| Airport table | `lib/pops.js` | Airport code → city coordinates, distance, and minimum RTT (light in fibre ≈ 200,000 km/s) |
| Analysis | `lib/analyze.js` | Joins everything and produces the totals, edges and insights |
| Popup | `popup/` | The UI. The map uses Leaflet with Esri tiles |

**Honest limits**
- A cross-origin server that doesn't send `Timing-Allow-Origin` hides its sizes and phases. Edgewise shows those requests as *hidden*.
- An extension can't run real traceroute, because there are no raw sockets. The map shows CDN edges, which the CDNs report themselves in headers.
- The optional **"Locate other servers"** toggle is off by default. When it's on, server IPs are sent to ipinfo.io (GeoIP) and to cloudflare-dns.com (a reverse-DNS lookup).
- **Anycast networks** (Google, Cloudflare, Amazon and others) announce the same IPs from hundreds of cities, so GeoIP returns the address they're *registered* to, e.g. Mountain View. Edgewise never draws those registered addresses. It reads the airport code from the server's DNS name where the network uses one (Google `bom07s30-in-f3.1e100.net` = Mumbai, CloudFront `….blr50.r.cloudfront.net` = Bengaluru), and otherwise labels the server "anycast: location unknown" and leaves it off the map.
- INP appears only after you click or type on the page.

## Demo mode: a self-running, self-recording video

Click **▶ Demo mode** in the popup footer. A setup page opens:

1. List 1–3 websites, choose your city and a narrator voice.
2. Click **Start demo**. Chrome asks what to share: choose the **Window** tab, then **this Chrome window**. (The first time, macOS may ask you to allow Chrome to record the screen in System Settings → Privacy & Security → Screen & System Audio Recording. Allow it, restart Chrome, and run again.)
3. Hands off for about 2 minutes. For each site, Edgewise opens it in a real tab (with captions over the page and the badge on the toolbar), then shows the report with an animated score, the load timeline, the top insights, and the map journey. It ends with a side-by-side comparison and an outro.
4. When it finishes, `edgewise-demo-….webm` lands in **Downloads**. YouTube accepts `.webm`, so upload it as it is.

Notes:
- All narration is generated from the real measurements. Captions are always burned into the video.
- The spoken voice is for pacing, and macOS usually doesn't include it in a *window* recording. For sound in the video, choose **Entire screen** with system audio, or add your own voice-over or music in iMovie or YouTube Studio.
- Chrome shows a "sharing this window" bar while it records. Click **Hide** on it.
- If a site shows a "verify you are human" check, open it once beforehand and get past the check, then run the demo.

### Product demo style + music (no editor needed)

1. In the Demo mode setup, choose **Style → Product demo**. You get a cold open ("Page feels slow? Server, network, or the page itself?"), short animated titles, a slow cinematic push-in on each scene, and no voice.
2. Untick **Record to a video file**. Press **Cmd+Shift+5**, choose *Record Selected Portion* around the Chrome window, start recording, then click **Start demo**. Stop the recording when the outro ends.
3. Download a track from **YouTube Studio → Audio Library** (copyright-safe).
4. Run:
   ```bash
   ./tools/make-video.sh ~/Desktop/Screen\ Recording….mov ~/Downloads/track.mp3 3
   ```
   The `3` skips the first 3 seconds (your click). You can add an end time in seconds as well. The result, `…-youtube.mp4`, is 1080p with picture and music fading in and out, ready to upload. Requires `brew install ffmpeg`.

## Preview the UI without installing

Open `popup/popup.html` from any local web server. Outside the extension, it loads sample data from `popup/mock.js`.
