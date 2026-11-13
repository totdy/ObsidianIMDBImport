# IMDb Importer for Obsidian

IMDb Importer fetches movie metadata from [OMDb](https://www.omdbapi.com/) and saves it as YAML frontmatter in your Obsidian vault. Fields with multiple values are stored as YAML lists, so they can be filtered and queried with [Obsidian Bases](https://help.obsidian.md/bases).

## Requirements

- Obsidian 1.1.0 or later
- An [OMDb API key](https://www.omdbapi.com/apikey.aspx)
- A `Shows/data` folder in your vault

The plugin currently uses a fixed destination and does not create the folder automatically.

## Installation

This repository contains the ready-to-run plugin files; there is no build step.

### Clone the repository

From the root of your vault, clone this repository into the community plugins directory:

```sh
git clone <repository-url> .obsidian/plugins/ObsidianIMDBImport
```

Replace `<repository-url>` with this repository's Git URL.

### Copy the files manually

1. Create `.obsidian/plugins/ObsidianIMDBImport` inside your vault.
2. Copy `main.js` and `manifest.json` from this repository into that directory.

After either installation method, restart Obsidian or reload community plugins. Open **Settings → Community plugins** and enable **IMDb Importer**.

## Configuration

1. Open **Settings → IMDb Importer**.
2. Enter your OMDb API key.
3. Ensure that `Shows/data` exists in your vault.

The API key is stored in Obsidian's local plugin data. Restart Obsidian or reload the plugin after updating `main.js` manually.

## Import a movie

1. Open the command palette.
2. Run **IMDb Importer: Import film from IMDb ID**.
3. Enter an IMDb title ID, such as `tt0111161`.
4. Optionally enter a free-form value in **Watched?**.
5. Select **Currently watching** if the movie is in progress.
6. Select the purple **Add** button.

The plugin requests the title from OMDb and writes it to `Shows/data/<IMDb-ID>.md`. Importing the same ID again overwrites the existing note.

Known multi-value properties—`Genre`, `Director`, `Writer`, `Actors`, `Language`, and `Country`—are saved as YAML lists:

```yaml
---
Watched: "2026-08-02"
Currently watching: true
Title: "Example Film"
Genre:
  - "Drama"
  - "Detective"
Actors:
  - "First Actor"
  - "Second Actor"
Plot: "A sentence containing commas remains a single value."
Ratings: "[{\"Source\":\"Internet Movie Database\",\"Value\":\"8.0/10\"}]"
---
```

`Currently watching` is always saved as the YAML boolean `true` or `false`, making it directly filterable in Obsidian Bases. Other OMDb properties remain scalar strings. `Ratings` remains serialized JSON text, while OMDb's internal `Response` field is not saved.

## Resync series

When a show gets a new season, its note still holds the old OMDb data (for example `totalSeasons: "1"`). To refresh it:

- **All ongoing series:** Open **Settings → IMDb Importer** and select **Resync series** under **Resync**, or run **IMDb Importer: Resync all series from OMDb**. Every note in `Shows/data` with `Type: series` is refetched, using one OMDb request per note. Series whose `Year` is a closed range, such as `2010–2015`, have ended and are skipped. Open-ended years, such as `2019–`, and single years are included.
- **One note:** Open the note and run **IMDb Importer: Resync current note from OMDb**. This works for movies and ended series too.

### API limits

The free OMDb key allows about 1,000 requests per day. The confirmation dialog shows how many requests a resync will use. Requests are sent one at a time with a short pause between them. If OMDb reports that the request limit has been reached, the resync stops immediately and reports how many notes were not checked. Run it again after the quota resets. Notes that were already up to date are simply reported as unchanged.

The resync overwrites only the properties OMDb returns. `Watched`, `Currently watching`, any properties you added yourself, and the note body are kept. When it finishes, a notice lists how many notes were updated and which series gained seasons.

## Migrate existing imports

Older versions stored multi-value properties as comma-separated strings, included OMDb's `Response` field, and did not have a current-watching property. To update them:

1. Open **Settings → IMDb Importer**.
2. Under **Data migration**, select **Preview migration**.
3. Review the number of matching notes and select **Migrate**.

Only files matching `Shows/data/tt<digits>.md` are considered. The migration converts the six known multi-value properties, removes `Response`, and adds `Currently watching: false` when the property is missing. Existing current-watching values, other frontmatter, and note content are preserved. Notes that are already migrated or cannot be read are skipped, so running it again is safe.

## Troubleshooting

- **Please set your OMDb API key:** Add the key under **Settings → IMDb Importer**.
- **Error from OMDb:** Confirm that the IMDb ID and API key are valid and that your OMDb quota has not been exceeded.
- **Failed to fetch or save film:** Check your network connection and confirm that `Shows/data` exists.
- **A note was replaced:** The filename is the IMDb ID, so importing that ID again intentionally overwrites its note.
- **Migration finds no notes:** Confirm that legacy notes are named like `tt0111161.md` and are directly inside `Shows/data`.

## How it works

The plugin registers an import command and a settings tab containing API-key and migration controls. The import modal collects an IMDb ID, watched value, and current-watching state, requests metadata from OMDb, converts known comma-delimited fields to arrays, and writes YAML frontmatter through the Obsidian Vault API. The migration uses Obsidian's frontmatter processor so note bodies and unrelated properties are retained.

The distributable implementation is in `main.js`, with plugin metadata in `manifest.json`. There is currently no source compilation or automated test workflow.

## License

This project is released under [CC0 1.0 Universal](LICENSE).
