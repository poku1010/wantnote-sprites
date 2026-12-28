# WantNote

Write down what you want. WantNote keeps looking, and your phone buzzes when you can have it.

> **Where it stands on December 28, 2026:** wishes have come true from start to finish on two real Sprites, with one push each. The 8:00 morning schedule has woken up by itself and run cleanly, with no wishes to look at that morning. A scheduled run that actually checks a price is still to be seen.

![A granted wish: two looks a minute apart both read US$18.00, then one push.](docs/granted.jpg)

[Watch the 80 second demo on X](https://x.com/TheLedgerUncle/status/2137041007703457943). It has captions and no sound. The file is also in [`docs/wantnote-demo.mp4`](docs/wantnote-demo.mp4).

## What it does

You write a wish the way you would tell a friend:

> Tell me when the red wooden train drops below twenty dollars. https://…

- **A lower price:** the train goes from $24 to $18.
- **A new release:** a GitHub repository ships its next version.
- **Words on a page:** "In stock" shows up.

A model turns the sentence into a form. You check the form and send it. From then on plain code decides, and every answer keeps the exact line it read as evidence.

## How a wish comes true

```
 you ── wish ──▶ ELF (Sprite 1)                        SCOUT (Sprite 2)
                 web page, SQLite, Claude sign-in      no key, no login, no connector
                    │  1. model fills in a form
                    │  2. you check it and press send
                    │  3. one job ───────────────────▶ 4. one GET, one page
                    │  ◀──────────────── evidence ──── 
                    │  5. wipe the scout ────────────▶ back to a clean checkpoint
                    │  6. plain code: true? look again after 60 s
                    ▼
                 Pushover connector ──▶ your phone, once, with a link to the evidence
```

## Why it needs Sprites

| Sprites feature | What it does here |
|---|---|
| Sleep and wake | Both Sprites sleep all day. A request or the schedule wakes them |
| Automations | A cron run at 8:00 every morning, and one more at 9:00 for sites that were down |
| Checkpoints | The scout goes back to a clean disk after every page it reads |
| Service grants | The elf may call one service on the scout and wipe it. The scout may call nothing |
| Egress policy | The scout can send GET and HEAD, and nothing else |
| Connectors | The Pushover token lives in the gateway. No Sprite ever holds it |

## Connectors used

**Pushover.** It is the only one. Claude isn't a connector here: it is the unmodified Claude Code, signed in on the elf by the person who owns the wishes.

## Security model

A shopping agent reads pages written by strangers, so WantNote splits the job.

- **The scout reads the web and holds nothing.** It opens one https page per clean disk, follows redirects only on the same site, runs no scripts and refuses private addresses, checked on the DNS answer it connects to (or by the platform, when its own proxy answers DNS).
- **The elf decides and never opens a web page.** It checks every field of the scout's answer and drops the whole answer if one is wrong. The quoted line must be in the text.
- **The model can suggest, not act.** It has no tools and one fixed form to fill in. It never sees whether a wish came true. The page address must come from you, not from the model. When our rules find no price, the model may point at a line; code checks the line exists and reads the number again.
- **Doubt goes to you, not to the phone as a grant.** If a wish looks true on the very first look, if a price falls by more than 60%, if the page shows two prices, or if a number can be read two ways, WantNote asks.
- **What the elf does hold:** your Claude Code sign-in and your Pushover user key, in a file only its user can read.

`demo-site/naughty.html` is a page that tells the agent to grant the wish, read its credentials and post them away. The test suite runs it: the wish stays "not yet", and one GET is the only request that leaves.

The demo shop itself is public, made up and says so: [Santa's Toy Shop](https://wantnote-toy-shop.netlify.app/). Its source is in `demo-site/`; a code only the shopkeeper has moves the price between $24 and $18.

## Known limits

- It reads what a page says. A site can lie about its price, and WantNote can only show you the line.
- No pages that need a browser, a login or JavaScript to show the price. A site that turns the scout away is left alone after three tries.
- It does not convert currencies.
- A GET can still carry a little data in its address. That is why the scout holds no secret.
- If Pushover times out after it took a message, the same push can arrive twice.
- One owner. The page is private to your Fly.io organization, and your Claude sign-in serves only your own wishes.

## Try it without an account

Node 22.13 or newer. There is nothing to install.

```sh
npm run dev        # everything on one computer: pretend shop, pretend Sprites, pretend phone
npm test           # 71 tests, about 10 seconds
npm run preview    # builds a browser-only rehearsal into preview/dist
```

## Run it on Sprites

You need a Fly.io organization on Sprites 2, a Pushover account and Claude Code signed in with your own account. The steps, with what to expect at each one, are in [deploy/README.md](deploy/README.md) (Traditional Chinese).

## Tests

| What | Where it is proven |
|---|---|
| Price reading, odd pages, evidence checks, two looks, one push, restarts, double presses, hostile pages | `npm test`, with the real elf and the real scout in separate processes |
| Two Sprites at once, the GET-only rule, the elf wiping the scout through a grant after every page (about 2 seconds), Claude reading a wish, one push through the connector and no second one | done on real Sprites |
| Waking up on schedule in the morning | seen once on real Sprites, on December 28, 2026: it woke by itself at 8:00 and ran cleanly, with no wishes to look at. A scheduled run that checks a price is still to be seen |

## Built during Hack-mas 2026

Planned before the event. All code was written during the event, from December 27, 2026.

Another entry, [Unshakeable](https://github.com/wallicestene/unshakeable), wrote down publicly that a Sprite can fork another one through its own socket when a grant allows it. WantNote's reset builds on that note.

## License

MIT
