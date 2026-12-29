# carepkg

carepkg (Care Package) is a site that lets you send and receive files/messages without file limits (*if* both users are online)! You log in, get your ID, send it to someone (preferably to only people you can trust with it), and then they can now send you stuff without any file limits. You can accept and decline packages *(messages/files)* depending on if you want it or not.

I made this project because I hate it when I try to send someone a video or a file and I get hit with a "This file is too big." So, to get around that, I switched to Google Drive, but then that got a little annoying, having to send a Google Drive link, and then waiting for Google to approve the files is just a waste of time. For myself, I just ran out of storage on Google Drive sending files so often. So to get around *those*, I finally decided to make Care Package, which doesn't have any of those issues. The only downside is that you have to tell the person "I sent you a file," which isn't as cool as just sending a file alone, but it's better than nothing.

Privacy is the thing I put first, *every package* is end-to-end encrypted, which means that we can't even view it. The server or anybody besides the sender and receiver can't read your packages. Emails are also kept as a hash, so we basically almost never see your email. If you'd want to see everything else I took under measure, then click *[here](https://carepkg.app/privacy)*, and how the encryption works is *[here](https://carepkg.app/security)* :)

The biggest issue is money, we don't have ads, it's free, and we don't even have your personal info. The way we make money is from purely donations, even the smallest donation of a few cents will help us a ton. You don't *have* to donate but it'd help a lot. It's not required, but you can do so *[here](https://ko-fi.com/namedtwilit)* <3

## Running It Yourself

To run it yourself, you do need Node installed and a Cloudflare account.

```
npm install
npx wrangler d1 migrations apply carepkg --local
npm run dev
```

All secrets should go in a .dev.vars file. Some names you may find handy are listed below.

- `ADMIN_KEY`, the admin key for signing into the admin page.
- `DISCORD_TOKEN`, the Discord Bot Token.
- `DISCORD_CHANNEL`, the reports channel for the Discord Bot.
- `DISCORD_USER`, your Discord UserID.
- `RESEND_KEY`, your Resend API Key.
- `PEPPER` , scrambles emails and IDS.
- `KOFI_TOKEN`, checks that donations really come from Ko-fi.
- `TURNSTILE_SECRET`, the bot check on login. Not needed when `DEV` is on.
- `TURN_KEY_ID` and `TURN_KEY_TOKEN`, the relay for networks that block direct transfers.
- `DEV` , set it to `1` to print login codes in the terminal instead of emailing them.

P.S: Another thing you may find handy, `npm run preview`  runs the minified version, and `npm run deploy` puts it live :)

## About The Name

carepkg is an already shortened version of Care Package. You never capitalize "carepkg," only "Care Package." The name doesn't have any meaning behind it.

**Our license. AGPL-3.0, see LICENSE.**

Thank you for viewing Care Package! :)
