# Putting Family Game Night on GoDaddy

This app is ready for **GoDaddy Node.js Hosting**. Start with the **free preview** (no plan or credit card needed) and only buy a plan once you've played a test game on it.

## What you'll need

- A GoDaddy account
- Your GitHub repo `lbrock3/family-game-night`, or the upload zip `family-game-night-godaddy.zip`
- Later, a GoDaddy **Web Hosting** plan (Economy is enough) to publish the app for real. Node.js Hosting is included with Web Hosting at no extra cost.

## Step 1: Make a free preview

1. Go to **godaddy.com/hosting/nodejs** and click **Start for Free**. Sign in or create an account.
2. Pick how to bring the app in:
   - **GitHub (recommended):** connect GitHub and choose `lbrock3/family-game-night`, branch `main`. Every `git push` then redeploys automatically, so your update routine stays the same.
   - **Zip upload:** upload `family-game-night-godaddy.zip`. It has `package.json` at the top level, as GoDaddy requires, and no `node_modules`.
3. If asked for a region, choose **North America**.
4. GoDaddy runs `npm install`, then `npm run build` (which does nothing for this app), then `npm start`. The app reads its port from GoDaddy automatically.
5. When it says the app is live, open the preview link it gives you.

## Step 2: Test it (2 minutes)

On two devices, for example your iPad and your phone:

1. Create a room on one device and join it from the other.
2. Send a chat message.
3. Start Yahtzee and take a turn on each device.
4. Tap **Join voice** on both and talk.

If all four work, GoDaddy is fine for game night.

*If the page loads but games feel a bit slower than on Render*, GoDaddy's network is probably blocking "live" WebSocket connections. The app then switches automatically to a slower backup connection, and every game still works. Voice chat isn't affected, because it goes directly between the players' devices.

## Step 3: Publish for real

1. Buy a **Web Hosting** plan (Economy). GoDaddy's prices change often, so check the checkout page for the current first-term and renewal price.
2. In Node.js Hosting, **publish** the app. It gets HTTPS automatically, which voice chat needs.
3. *(Optional)* Connect a domain in the app's **Settings**. If the domain is at GoDaddy, it's one click.
4. Share the new link with the family. On iPads and iPhones, open it in Safari and use **Share → Add to Home Screen** again, because Home Screen icons point to one specific address.

## Keeping it updated

- **With GitHub connected:** unzip the update, then `git add .`, `git commit -m "..."` and `git push`, exactly as now. GoDaddy redeploys on its own.
- **With zip uploads:** upload the new `family-game-night-godaddy.zip` in the app's dashboard.

## Saved games and the database

Games save automatically to the **MySQL database that comes with your app** (app **Settings → Hosted Database**). GoDaddy gives the app the database connection settings (`DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`) automatically, so there's nothing to set up. The app creates its one table, `fgn_saved_games`, the first time it runs.

- Publishing an update or pushing to GitHub doesn't touch the database, so saved games survive.
- The preview and the live app share the database, but each web address keeps its own saved games, so testing on the preview link never mixes with brockgame.com.
- **Export SQL** on the Hosted Database page downloads a backup whenever you want one.
- If the database ever isn't connected, the app falls back to a file on GoDaddy's disk, which GoDaddy also keeps between deploys.
- To check which one it's using, open **Logs → Publish**. The start-up line ends with `(saved games: mysql, TLS)` (or a similar `mysql, …` note about the connection) when the database is in use, or `(saved games: file)` when it fell back to a file. If it fell back, the line just before explains why.

## Settings you might use later

Set these under the app's **Secrets / environment variables** in GoDaddy:

| Name | What it's for |
|---|---|
| `TURN_URL`, `TURN_USER`, `TURN_PASS` | Only if some players can't hear each other on strict networks (see README) |
| `SAVE_DAYS` | How many days to keep saved games (default 30) |

You don't need to set `PORT`. GoDaddy provides it.

## If something goes wrong

- **Build failed:** open the build log. GoDaddy's assistant usually explains the fix. This app only needs `npm install`, a build step that does nothing, and `npm start`.
- **"No game room with that code" after an update:** a room with no game running isn't saved, so create a new room. Rooms with a game in progress reopen by themselves when someone uses the code or taps **Continue**.
- **"Could not open the saved game right now":** the database didn't answer. Wait a minute and try again, and check **Logs** for a line starting with `Could not`.
- GoDaddy support is available 24/7 by phone and chat.

## Leaving Render

Once GoDaddy is working, you can delete the Render service, or keep it as a backup. The two don't interfere.
