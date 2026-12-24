# Which trackers slow this page down the most, and how much faster is it without them?

- **When:** 2026-12-24T05:05:13.512Z
- **Page:** https://www.deccanherald.com/
- **Model:** gemini-3.8-flash
- **Tools used:** `find_trackers` ×1, `measure_without` ×4
- **Queries to the model:** 6
- **Time:** 146 s
- **Tokens:** 13826 in, 1546 out ($0.0162)

## Query 1

Sent to the model: the instructions, the tool list and all 1 earlier message(s).

**Reason:** Finding the trackers loaded by Deccan Herald to see which ones might be slowing down the page.

**Tool call:** `find_trackers`

```json
{
  "url": "https://www.deccanherald.com/"
}
```

**Tool result:** `find_trackers`

```json
{
  "url": "https://www.deccanherald.com/",
  "trackers": [
    {
      "company": "Google Ads",
      "purpose": "advertising",
      "requests": 16,
      "kb_at_least": 591
    },
    {
      "company": "Taboola",
      "purpose": "sponsored links",
      "requests": 4,
      "kb_at_least": 401
    },
    {
      "company": "Microsoft Clarity",
      "purpose": "session recording",
      "requests": 4,
      "kb_at_least": 1
    },
    {
      "company": "Google Tag Manager",
      "purpose": "loads other tags",
      "requests": 3,
      "kb_at_least": 561
    },
    {
      "company": "Meta (Facebook)",
      "purpose": "advertising and social",
      "requests": 2,
      "kb_at_least": 282
    },
    {
      "company": "Reddit",
      "purpose": "advertising",
      "requests": 2,
      "kb_at_least": 28
    },
    {
      "company": "Microsoft Ads",
      "purpose": "advertising",
      "requests": 2,
      "kb_at_least": 16
    },
    {
      "company": "Comscore",
      "purpose": "audience measurement",
      "requests": 2,
      "kb_at_least": 0
    },
    {
      "company": "Google Analytics",
      "purpose": "visitor analytics",
      "requests": 2,
      "kb_at_least": 0
    },
    {
      "company": "iZooto",
      "purpose": "push notifications",
      "requests": 2,
      "kb_at_least": 0
    }
  ],
  "tracker_requests": 39,
  "unrecognised_third_parties": [
    "fea.assettype.com",
    "fonts.googleapis.com",
    "fonts.gstatic.com",
    "applets.ebxcdn.com",
    "accounts.google.com",
    "fundingchoicesmessages.google.com",
    "www.google.com",
    "d3-36c34dc0877246a0b32c4f4e24be6ce8.ecs.us-east-1.on.aws",
    "news.google.com",
    "www.gstatic.com"
  ],
  "unrecognised_count": 10
}
```

## Query 2

Sent to the model: the instructions, the tool list and all 3 earlier message(s).

**Reason:** Testing how much faster Deccan Herald loads when all detected trackers are blocked together.

**Tool call:** `measure_without`

```json
{
  "companies": [
    "Google Ads",
    "Taboola",
    "Microsoft Clarity",
    "Google Tag Manager",
    "Meta (Facebook)",
    "Reddit",
    "Microsoft Ads",
    "Comscore",
    "Google Analytics",
    "iZooto"
  ],
  "url": "https://www.deccanherald.com/"
}
```

**Tool result:** `measure_without`

```json
{
  "url": "https://www.deccanherald.com/",
  "blocked": [
    "Google Ads",
    "Taboola",
    "Microsoft Clarity",
    "Google Tag Manager",
    "Meta (Facebook)",
    "Reddit",
    "Microsoft Ads",
    "Comscore",
    "Google Analytics",
    "iZooto"
  ],
  "tracker_requests_blocked": 37,
  "loads_each": 3,
  "with_trackers_ms": {
    "median": 2636,
    "fastest": 2468,
    "slowest": 2732
  },
  "without_trackers_ms": {
    "median": 1132,
    "fastest": 1078,
    "slowest": 1327
  },
  "saved_ms": 1504,
  "saved_pct": 57,
  "clear_difference": true,
  "meaning": "The difference is larger than the normal variation between loads."
}
```

## Query 3

Sent to the model: the instructions, the tool list and all 5 earlier message(s).

**Reason:** Testing the load time impact of Google Ads individually, which made the most tracker requests.

**Tool call:** `measure_without`

```json
{
  "url": "https://www.deccanherald.com/",
  "companies": [
    "Google Ads"
  ]
}
```

**Tool result:** `measure_without`

```json
{
  "url": "https://www.deccanherald.com/",
  "blocked": [
    "Google Ads"
  ],
  "tracker_requests_blocked": 16,
  "loads_each": 3,
  "with_trackers_ms": {
    "median": 2877,
    "fastest": 2707,
    "slowest": 3330
  },
  "without_trackers_ms": {
    "median": 1888,
    "fastest": 1870,
    "slowest": 1896
  },
  "saved_ms": 989,
  "saved_pct": 34,
  "clear_difference": true,
  "meaning": "The difference is larger than the normal variation between loads."
}
```

## Query 4

Sent to the model: the instructions, the tool list and all 7 earlier message(s).

**Reason:** Testing the load time impact of Taboola individually, which had four requests.

**Tool call:** `measure_without`

```json
{
  "url": "https://www.deccanherald.com/",
  "companies": [
    "Taboola"
  ]
}
```

**Tool result:** `measure_without`

```json
{
  "url": "https://www.deccanherald.com/",
  "blocked": [
    "Taboola"
  ],
  "tracker_requests_blocked": 4,
  "loads_each": 3,
  "with_trackers_ms": {
    "median": 3434,
    "fastest": 3117,
    "slowest": 3443
  },
  "without_trackers_ms": {
    "median": 3035,
    "fastest": 2910,
    "slowest": 3769
  },
  "saved_ms": 399,
  "saved_pct": 12,
  "clear_difference": false,
  "meaning": "The difference is too small or too uneven to trust. Do not claim that blocking these helps or hurts."
}
```

## Query 5

Sent to the model: the instructions, the tool list and all 9 earlier message(s).

**Reason:** Testing the load time impact of Microsoft Clarity individually, which also had four requests.

**Tool call:** `measure_without`

```json
{
  "url": "https://www.deccanherald.com/",
  "companies": [
    "Microsoft Clarity"
  ]
}
```

**Tool result:** `measure_without`

```json
{
  "url": "https://www.deccanherald.com/",
  "blocked": [
    "Microsoft Clarity"
  ],
  "tracker_requests_blocked": 3,
  "loads_each": 3,
  "with_trackers_ms": {
    "median": 3126,
    "fastest": 3030,
    "slowest": 3324
  },
  "without_trackers_ms": {
    "median": 2643,
    "fastest": 2298,
    "slowest": 3060
  },
  "saved_ms": 483,
  "saved_pct": 15,
  "clear_difference": false,
  "meaning": "The difference is too small or too uneven to trust. Do not claim that blocking these helps or hurts."
}
```

## Query 6

Sent to the model: the instructions, the tool list and all 11 earlier message(s).

**Final answer**

> Google Ads slows the page down the most. Blocking all trackers saved 1504 ms (57%), cutting median load time from 2636 ms to 1132 ms. Blocking Google Ads alone saved 989 ms (34%), dropping median load time from 2877 ms to 1888 ms. For Taboola and Microsoft Clarity, the difference was too small or uneven to trust. Google Tag Manager, Meta (Facebook), Reddit, Microsoft Ads, Comscore, Google Analytics, and iZooto were not tested alone.
