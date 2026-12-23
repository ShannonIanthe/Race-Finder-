# Race Finder 🏃

Ask Claude for a half marathon in Spain and get a shortlist, today's price, and a calendar file with the last day before the price goes up.

> Find me a half marathon by the sea in spring for under €40.

It's an MCP server, which is a small add-on for Claude Desktop. There's no app, website or account.

## Tools

| Tool | What it does |
|---|---|
| `search_races` | Filters 42 half marathons in 2027 by date, place, sea, flat route and budget |
| `get_race_price` | Shows every published price and deadline, then checks the race's own page for changes |
| `add_to_calendar` | Writes an `.ics` file with race day, the last day at today's price and the closing date |

## What's in the list

- **42 races, not every race in Spain.** Many 2027 races haven't set a date yet, so they're left out.
- **25 have a price.** The others haven't published one, or it couldn't be read. Those say "unknown" and link to the organiser.
- **Everything was checked on 23 December 2026.** 39 dates come from the organiser. Barcelona's comes from the press. Sant Cugat and Ibiza come from a third-party calendar and are marked as unconfirmed.
- **Some prices go up as bibs sell**, not on a date. If the organiser doesn't say which price is on sale, you get the range.
- **"Seaside town" isn't "seaside route".** The list keeps them apart, because not every organiser describes the route.

Check the organiser's page before you pay or book travel.

## Setup on Windows (about 10 minutes)

You need **Node.js 20.18.1 or newer** (`node --version` in PowerShell). If that errors, install the LTS version from [nodejs.org](https://nodejs.org), then reopen PowerShell.

**1. Download and build**

```powershell
cd $HOME
git clone https://github.com/ShannonIanthe/Race-Finder- race-finder
cd race-finder
npm install
```

**2. Get the two paths for the config**

```powershell
(Get-Command node).Source
(Resolve-Path dist\server.js).Path
```

**3. Edit the Claude Desktop config**

Quit Claude Desktop fully first (**File > Exit**, not the X). Then:

```powershell
notepad "$env:APPDATA\Claude\claude_desktop_config.json"
```

Add `race-finder` inside `mcpServers`, next to any servers already there. Use your paths from step 2, with every `\` doubled:

```json
{
  "mcpServers": {
    "race-finder": {
      "command": "C:\\Program Files\\nodejs\\node.exe",
      "args": ["C:\\Users\\YOU\\race-finder\\dist\\server.js"]
    }
  }
}
```

Save and reopen Claude Desktop. The three tools appear in the tools menu.

**macOS / Linux:** same steps. On macOS the config is at `~/Library/Application Support/Claude/claude_desktop_config.json`, and `which node` gives you the node path.

## Adding it to your calendar

Files are saved in a `race-finder` folder in your home folder.

- **Apple Calendar on iPhone:** email the file to yourself, tap it in Mail, then tap **Add All**.
- **Apple Calendar on Mac, or Outlook:** open the file.
- **Google Calendar:** on a computer, go to **Settings > Import & export** and choose the file.

## How the live check works

Every organiser lays out prices differently, so there's no reader per website. Code finds the lines that mention a price, and Claude makes sense of them.

- It only opens pages from the race list, one at a time, when you ask about a race.
- It follows each site's `robots.txt`. If a site says no, you get the saved price and the link.
- Some pages load their prices late or show them as an image. Then you get the saved price too.

## Updating the list

Races live in `data/races-2027.json`. Edit a race, change `checked_on` when you've rechecked the list, and run `npm test`. The tests catch prices or deadlines in the wrong order and races that aren't on a weekend.

## Credits

[Azaña Running Lab's calendar](https://azanarunninglab.com/calendario-medias-maratones-espana/) helped find which races exist. It also lists the races that don't have a date yet.

Not affiliated with any race.

## License

MIT
