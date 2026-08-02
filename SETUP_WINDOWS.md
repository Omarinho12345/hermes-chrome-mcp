# Windows Setup

This is the Windows setup guide for `hermes-chrome-mcp`.

This MCP server lets Hermes control Chrome on your machine.

---

## 1. Install Node.js

Install Node.js LTS:

https://nodejs.org/

After installing, open a new terminal and check:

```bash
node -v
npm -v
```

---

## 2. Clone the repository

```bash
git clone https://github.com/Omarinho12345/hermes-chrome-mcp.git
cd hermes-chrome-mcp
```

Or download the ZIP from GitHub and extract it.

---

## 3. Run setup

Double-click:

```text
setup.bat
```

Or run:

```bash
npm install
npm run build
```

This creates:

```text
dist/index.js
```

That file is the MCP server Hermes will run.

---

## 4. Edit the Hermes MCP config

Open:

```text
hermes-mcp-config.json
```

Change this line:

```json
"C:\\Users\\YOUR_USER\\hermes-chrome-mcp\\dist\\index.js"
```

to the real path on your machine.

Example:

```json
"C:\\Users\\Omar\\hermes-chrome-mcp\\dist\\index.js"
```

Important:

In JSON, backslashes must be doubled:

```text
C:\Users\Omar\hermes-chrome-mcp\dist\index.js
```

becomes:

```json
"C:\\Users\\Omar\\hermes-chrome-mcp\\dist\\index.js"
```

---

## 5. Chrome profile settings

Inside `hermes-mcp-config.json`:

```json
"CHROME_USER_DATA_DIR": ""
```

If empty, the server will try to use:

```text
%LOCALAPPDATA%\Google\Chrome\User Data
```

Usually:

```text
C:\Users\YOUR_USER\AppData\Local\Google\Chrome\User Data
```

If you want to set it manually, use doubled backslashes:

```json
"CHROME_USER_DATA_DIR": "C:\\Users\\YOUR_USER\\AppData\\Local\\Google\\Chrome\\User Data"
```

Chrome profile directory:

```json
"CHROME_PROFILE_DIRECTORY": "Default"
```

If your Chrome profile is not Default, change it.

Examples:

```json
"CHROME_PROFILE_DIRECTORY": "Profile 1"
```

or:

```json
"CHROME_PROFILE_DIRECTORY": "Profile 2"
```

---

## 6. Add config to Hermes

Add the contents of `hermes-mcp-config.json` to your Hermes MCP configuration.

The server name will be:

```text
chrome-control
```

---

## 7. Close Chrome completely

Because this uses your real Chrome profile directly, Chrome must be closed.

You can run:

```text
close-chrome.bat
```

Or manually run:

```bash
taskkill /F /IM chrome.exe
```

---

## 8. Test inside Hermes

Ask Hermes:

```text
Use chrome-control.

Call browser.start.
Then call browser.goto with url https://example.com
Then call browser.snapshot.
Then call browser.screenshot.
```

If supervised mode is enabled, Hermes will ask you to approve actions like click/type.

---

## 9. Supervised mode

Supervised mode is enabled by default:

```json
"SUPERVISED": "true"
```

These tools require approval:

```text
browser.click
browser.type
browser.press
browser.close
```

When approval is required, the MCP server returns a `confirm_id`.

Hermes should ask you:

```text
Approve this browser action?
```

If you approve, Hermes calls the same tool again with the same arguments plus `confirm_id`.

---

## 10. Optional domain allowlist

If you want the agent to only open certain domains, set:

```json
"ALLOWED_DOMAINS": "github.com,example.com"
```

Leave empty to allow all domains.

---

## Troubleshooting

### Chrome does not start

Close Chrome fully:

```bash
taskkill /F /IM chrome.exe
```

Then try again.

---

### Profile not found

Set `CHROME_USER_DATA_DIR` manually.

Example:

```json
"CHROME_USER_DATA_DIR": "C:\\Users\\YOUR_USER\\AppData\\Local\\Google\\Chrome\\User Data"
```

---

### Wrong profile is used

Change:

```json
"CHROME_PROFILE_DIRECTORY": "Default"
```

to your actual Chrome profile folder name.

Chrome profile folders are usually inside:

```text
C:\Users\YOUR_USER\AppData\Local\Google\Chrome\User Data
```

Examples:

```text
Default
Profile 1
Profile 2
```

---

### Node is not recognized

Install Node.js LTS and open a new terminal.

https://nodejs.org/
