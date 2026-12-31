# Social Media Manager

[Tiếng Việt](README.md) · **English**

A desktop app to write a post once and publish it to many **Facebook, Instagram and Threads** accounts. Your data stays on your computer, and no server is needed.

### [⬇ Download the latest version](https://github.com/VyNguyen0102/SocialMedia/releases/latest)

## Install

On the download page, scroll to **Assets** and choose the file for your computer:

| Your computer | Download the file ending in |
|---|---|
| Windows 10 / 11 (64-bit) | `-setup.exe` |
| Mac with Apple chip (M1 or later) | `-mac-arm64.dmg` |
| Mac with Intel chip | `-mac-x64.dmg` |

Not sure which chip your Mac has? Click the Apple icon in the top left corner → **About This Mac**.

The app has no paid certificate, so your system shows a warning the first time:

- **Windows:** open the downloaded file and click **More info → Run anyway**.
- **Mac:** open the `.dmg` file, drag **Social Media Manager** to **Applications** and open the app. When it is blocked, go to **System Settings → Privacy & Security**, scroll down and click **Open Anyway**.

Change the language in **Settings → General → Language**.

## Quick start

1. Go to **Accounts**, click **Add personal profile**, **Add Instagram** or **Add Threads**, and log in in the window that opens. The app never reads or stores your password.
2. Go to **Posts → New post**, write the text, add images or video, and choose the accounts to post to.
3. Click **Post assisted**. The app opens the website and fills in the post. You review it and **click the post button yourself**.

## Two ways to post

| | Post assisted | Automatic |
|---|---|---|
| Works for | Personal Facebook, Instagram, Threads | Facebook pages, Instagram, Threads |
| What you need | Only a login | A Meta App ID, entered in **Settings** |
| At the scheduled time | The app reminds you, and you post | The app posts by itself |

For posts to go out on time, the computer must be on and the app running. The app keeps running when you close its window. To stop it, click its icon in the system tray (Windows) or menu bar (Mac) and choose **Quit**.

## Main features

### Scheduling

Choose a time for each post, or click **Add to queue** to use the next free time. In **Calendar**, drag posts to another day. The **Posting limits** of each account set the posts per day, the time between posts and the hours to post in.

### Account notes

Every account has a note right in the **Accounts** list, to remember which client it is for, what it is used for and what it posts about. Click **Add note** to write; it supports bold, italic, underline, strikethrough and lists. While an account is open in the app's browser, click the round button floating at the bottom left of the web page to read and edit its note; it is saved automatically.

### Sample posts

A library of real posts worth learning from, in **Posts → Samples**. There are three ways to add them:

- **From the browser in the app:** in **Accounts**, click **Open** on an account and visit a page or group on Facebook or Threads. Click **Show posts**, then **Save as sample** on the post you want. Click **Bookmark** to come back to the page quickly.
- **By hand:** click **Add sample**.
- **From Excel:** click **Import from Excel** and fill in the template.

Once there are enough numbers (5 posts by default), the app works out which posts won and which lost.

### Write from samples

Click **Write from samples**, enter your product and pick up to 3 samples. Write the post yourself, use AI, or copy the prompt to ChatGPT or Gemini and paste the answer back. The app warns about wording copied from a sample, worn-out words and numbers that are not in the product facts. Every post is saved as a draft.

### AI (optional)

Add a provider in **Settings → AI** to write posts and create images and videos. The AI provider charges you for its use. Without AI you can still write, schedule, publish and use samples.

### Import many posts from Excel

In **Posts**, click **Import from Excel**, download the template, fill in one post per row and choose the file.

## Data and backup

- Posts, media, accounts and logins are stored on your computer. The app sends content only to the services you use, such as Facebook or your AI provider.
- Go to **Settings → Backup** to export everything to one file, or to restore it on another computer. Backups do not include browser logins, so you have to log in again there.

## Updates

- **Windows:** the app downloads new versions itself. Click **Restart to update**.
- **Mac:** the app tells you about a new version. Click **Download** and install it over the old one. Your data stays.

## Troubleshooting

| Problem | What to do |
|---|---|
| An account is logged out | Go to **Accounts** and log in again |
| Post assisted could not fill in the post | Follow the bar in the app: paste the copied text and add the images from the folder that opened |
| **Show posts** finds nothing | Scroll the page to load more posts. Only Facebook and Threads are supported |
| Anything else | **Settings → Logs → Open log folder**, then send the log file to the person who supports you |

## For developers

Requires Node.js 24.

```bash
npm ci
npm run dev        # run in development
npm test           # unit tests
npm run test:e2e   # interface tests
npm run dist       # build the installer for this computer
```

How to release a new version (in Vietnamese): [docs/RELEASING.md](docs/RELEASING.md).
