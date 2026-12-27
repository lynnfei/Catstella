# Catstella UI Locales (`locales/`)

Catstella uses Simplified Chinese (`zh-CN`) as its source copy in templates and compiles all translation dictionaries from `locales/<bcp47>.json` into `src-tauri/settings-hud/i18n.js` (and `Gemini-Web-Companion/locales/<bcp47>.json` into `content/i18n.js`).

## File Format

Each locale file is UTF-8 JSON (without BOM):

```json
{
  "schema": 1,
  "locale": "en-US",
  "name": "English",
  "nativeName": "English",
  "scope": "desktop",
  "messages": {
    "桌宠": "Pet",
    "外观": "Appearance"
  }
}
```

## Contributing a Translation or Fix

1. Edit `locales/en-US.json`, or copy it to a new BCP-47 filename such as `locales/ja-JP.json` or `locales/ko-KR.json`.
2. Update `locale`, `name`, `nativeName`, and translate the values inside `messages` (keep keys unchanged and preserve placeholders / numbers / brand names like `Catstella`, `Antigravity`, `CDP`).
3. Run the locale sync script so the runtime bundle picks up your changes:
   ```bash
   npm run sync:locales
   npm run prepare:frontend
   ```
4. For pet dialogue lines (idle chatter & mood bubbles), also add a matching dialogue file under `Antigravity-Cat-Widget/assets/dialogue/<locale>.json`.
