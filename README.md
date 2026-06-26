# LocalShare

A zero-config LAN file and text sharing tool. Run it on one machine, then any device on the same Wi-Fi/LAN can instantly share files and text snippets — no internet required, no accounts, no cloud.

---

## Setup

### Prerequisites
- [Node.js](https://nodejs.org) 16 or newer installed on the host machine.

### Install dependencies (one time only)

Open a terminal in this folder and run:

```
npm install
```

---

## Running LocalShare

### Option A — Terminal

```
npm start
```

### Option B — Double-click `start.bat` (Windows)

Double-click `start.bat` in the `LocalShare` folder. A terminal window will open showing the LAN URL and a QR code.

On first run, **Windows Firewall will ask if Node.js should be allowed on the network — click "Allow access"**. Without this, other devices on the LAN cannot connect.

---

## Connecting from other devices

When the server starts, it prints something like:

```
┌─────────────────────────────────────────┐
│           LocalShare is running          │
├─────────────────────────────────────────┤
│  URL: http://192.168.1.42:3000           │
│  Share this address or scan the QR code  │
└─────────────────────────────────────────┘
```

### Options:
1. **Scan the QR code** shown in the terminal with your phone camera or a QR scanner app.
2. **Scan the QR code on the web page** — open the URL on any browser and a QR image is shown at the top.
3. **Type the URL directly** into any browser on the same network.

All connected devices see file and text updates in real time via WebSocket.

---

## Features

| Feature | Details |
|---|---|
| File upload | Drag-and-drop or click to choose. Multiple files at once. No size limit. |
| File deduplication | If `photo.jpg` already exists, new uploads become `photo_1.jpg`, `photo_2.jpg`, etc. |
| File download | Click the **Download** button on any file row. |
| File delete | Click **Delete** — all connected devices see it removed instantly. |
| Text sharing | Paste or type any text, click **Share** (or Ctrl+Enter). Appears on all devices. |
| Copy snippets | Click **Copy** on any text snippet to copy it to the clipboard. |
| QR code | Shown both in the terminal and on the web page for easy mobile access. |
| Auto-reconnect | If the WebSocket drops, the browser reconnects automatically with exponential backoff. |
| Clean slate | The `shared/` folder is **wiped every time the server starts** — nothing persists across restarts. |

---

## Windows Auto-Start (optional)

To have LocalShare start automatically when you log in to Windows:

1. Press **Win + R**, type `shell:startup`, press Enter — this opens your Startup folder.
2. Right-click inside the folder → **New → Shortcut**.
3. Browse to `start.bat` inside the `LocalShare` folder.
4. Click **Finish**.

Now LocalShare will start in the background whenever you log in.

> **Note:** The host machine must be **on and awake** for other devices to connect. If the host sleeps or the network changes IP, clients will need to reconnect to the new URL.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| "Cannot connect" from another device | Make sure Windows Firewall allowed Node.js. Re-run server and click **Allow** on the firewall prompt. |
| QR code not showing in terminal | Some terminals don't render Unicode well. Use the QR image on the web page instead. |
| Port 3000 already in use | Stop the other process or change `PORT` in `server.js`. |
| `node` not found | Install Node.js from https://nodejs.org and restart the terminal. |

---

## File Structure

```
LocalShare/
├── server.js          ← Express + WebSocket server
├── package.json
├── start.bat          ← Windows launcher
├── shared/            ← Uploaded files (wiped on restart)
└── public/
    ├── index.html
    ├── style.css
    └── app.js
```
