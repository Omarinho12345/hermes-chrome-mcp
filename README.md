# hermes-chrome-mcp

Local Chrome-control MCP server for Hermes.

This gives Hermes Manus-like browser control on your Windows machine.

## Warning

This project is configured to use your real Chrome profile directly.

Before starting the MCP server:

1. Close Chrome completely.
2. Make sure no Chrome background processes are running.
3. Optional: run `taskkill /F /IM chrome.exe` if Chrome is stuck.

If Chrome is open, Windows will block access to the same Chrome profile.

## Setup

```bash
npm install
npm run build
```

## Hermes MCP configuration

Add the contents of `hermes-mcp-config.json` to your Hermes MCP configuration.

Then replace:

```text
C:\\Users\\YOUR_USER\\hermes-chrome-mcp\\dist\\index.js
```

with the real path to this project on your machine.

If your Chrome profile is not `Default`, change:

```json
"CHROME_PROFILE_DIRECTORY": "Default"
```

to your profile folder name, for example:

```json
"CHROME_PROFILE_DIRECTORY": "Profile 1"
```

## Environment variables

| Variable | Description | Default |
|---|---|---|
| `CHROME_USER_DATA_DIR` | Chrome User Data directory | Windows default Chrome path |
| `CHROME_PROFILE_DIRECTORY` | Chrome profile folder | `Default` |
| `CHROME_EXECUTABLE_PATH` | Optional custom Chrome executable | empty |
| `HEADLESS` | Run headless | `false` |
| `SUPERVISED` | Require confirmation for dangerous actions | `true` |
| `ALLOWED_DOMAINS` | Comma-separated allowed domains, empty means all | empty |

## Tools

- `browser.start`
- `browser.open`
- `browser.goto`
- `browser.snapshot`
- `browser.screenshot`
- `browser.click`
- `browser.type`
- `browser.press`
- `browser.scroll`
- `browser.wait`
- `browser.extract`
- `browser.tabs`
- `browser.close`

## Supervised mode

When `SUPERVISED=true`, these tools require confirmation:

- `browser.click`
- `browser.type`
- `browser.press`
- `browser.close`

The tool will return a `confirm_id`.

Hermes must ask the user for approval, then call the same tool again with that `confirm_id`.
