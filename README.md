# vlt-styles

Community Style Bank (`vlt-bank/v1` + `vlt-pack/v1`) for **FeedVlt** and **VidVlt**.

## Using in FeedVlt / VidVlt

Open **Settings → Appearance → Style Packs & Bank → Browse Style Bank** and paste:

```
https://raw.githubusercontent.com/Cotions/vlt-styles/main/manifest.json
```

Some styles come in several looks, such as day, night and rain. They share one card; open it to pick one.

## Contributing a pack

1. Export a `.vlt-pack.json` file from **Effects Studio** or **Appearance Settings** (or author one following `vlt-pack/v1`).
2. Add it to `packs/<id>.vlt-pack.json`.
3. Register it in `manifest.json`.
4. Update the pack hashes and `all-packs.json`, then run validation:

```bash
npm install
npm run build
npm test
```
